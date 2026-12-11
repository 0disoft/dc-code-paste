import { getSchema, type JSONContent } from "@tiptap/core";
import { describe, expect, test } from "vitest";
import { exportDocumentToMarkdown } from "#lib/dc/export-markdown.ts";
import { createEditorExtensions } from "#lib/editor/extensions.ts";
import { parseMarkdownToDocument, reviewMarkdownImport } from "#lib/editor/markdown-import.ts";

const schema = getSchema(createEditorExtensions());
const text = (value: string): JSONContent => ({ type: "text", text: value });
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });

function roundtrip(source: string) {
  const original = parseMarkdownToDocument(source);
  const result = exportDocumentToMarkdown(original);
  const review = reviewMarkdownImport(result.markdown, { sanitizeCodeHighlightLines: true });
  expect(review.diagnostics).toEqual([]);
  const restored = schema.nodeFromJSON(review.document);
  restored.check();
  expect(restored.toJSON()).toEqual(schema.nodeFromJSON(original).toJSON());
  return result;
}

describe("Markdown export", () => {
  test.each([
    { type: "paragraph", value: "    들여쓴 일반 문장" },
    { type: "paragraph", value: "\t앞과 뒤에 공백  " },
    { type: "paragraph", value: "  " },
    { type: "heading", value: "제목 끝의 # 문자 ##" },
    { type: "sectionHeading", value: "  구간 제목 #  " },
  ])("preserves literal $type boundaries for $value", ({ type, value }) => {
    const original = schema.nodeFromJSON({
      type: "doc",
      content: [{ type, content: [text(value)] }],
    });
    original.check();
    const exported = exportDocumentToMarkdown(original.toJSON());
    const review = reviewMarkdownImport(exported.markdown);
    expect(review.diagnostics).toEqual([]);
    expect(schema.nodeFromJSON(review.document).toJSON()).toEqual(original.toJSON());
  });

  test.each([
    { before: "", emphasized: "가나", after: "다" },
    { before: "foo", emphasized: "bar", after: "" },
    { before: "foo", emphasized: "12", after: "bar" },
  ])("round-trips partial italic in a bold word ($before/$emphasized/$after)", (parts) => {
    const original: JSONContent = {
      type: "doc",
      content: [
        paragraph(
          ...Object.entries(parts)
            .filter(([, value]) => value.length > 0)
            .map(([key, value]) => ({
              ...text(value),
              marks:
                key === "emphasized" ? [{ type: "bold" }, { type: "italic" }] : [{ type: "bold" }],
            })),
        ),
      ],
    };
    const result = exportDocumentToMarkdown(original);
    const restored = schema.nodeFromJSON(parseMarkdownToDocument(result.markdown));
    restored.check();
    expect(restored.toJSON()).toEqual(schema.nodeFromJSON(original).toJSON());
  });

  test("round-trips standard blocks, an ordinary link, and code in a nested list", () => {
    const result = roundtrip(
      [
        "# 제목",
        "",
        "## 구간",
        "",
        "이 문장은 **굵고 _기울게_** 입니다. `inline`  ",
        "줄바꿈입니다.",
        "",
        "[예제 링크](<https://example.com/path(a)>)",
        "",
        "7. 첫째",
        "   - 하위 항목",
        "",
        "   ```fy",
        "     let x = 1;  ",
        "   \treturn x;",
        "   ```",
        "",
        "   계속 설명",
        "",
        "8. 둘째",
        "9. https://example.org",
        "",
        "> 인용",
        ">",
        "> 두 번째 문단",
        "",
        "---",
        "",
        "| 항목 | 값 |",
        "| --- | --- |",
        "| 파이프 \\| | `a\\|b` |",
        "",
        "| 한 열 |",
        "| --- |",
        "| 한 값 |",
      ].join("\n"),
    );
    expect(result.losses).toEqual([]);
  });

  test("round-trips existing editorial directives, including nested callouts", () => {
    const result = roundtrip(
      [
        ":::hero",
        "label: 새 글",
        "공개 제목",
        "소개 문장",
        ":::",
        "",
        "::::tip",
        "label: 도움말",
        "color: #aabbcc",
        "",
        "여기를 읽어요.",
        "",
        ":::warning",
        "주의하세요.",
        ":::",
        "::::",
        "",
        ":::summary",
        "label: 기억할 점",
        "- **요점**",
        "- 둘째",
        ":::",
        "",
        ":::tutorial",
        "01. 시작 :: 먼저 살펴본다.",
        "03. `fn()`을 부른다.",
        ":::",
        "",
        ":::comparison",
        "Before:",
        "- 시작",
        "After:",
        "- 끝",
        ":::",
        "",
        ":::references",
        "- [자료](https://example.com/docs)",
        ":::",
        "",
        ":::cta vertical",
        "- [실행](https://example.com/run)",
        ":::",
        "",
        ":::linkbox",
        "[문서 \\[링크\\]](<https://example.com/link(a)>)",
        ":::",
      ].join("\n"),
    );
    expect(result.losses).toEqual([]);
  });

  test("keeps tutorial titles, distinct step numbers, and code for a step with multiple blocks", () => {
    const original = {
      type: "doc",
      content: [
        {
          type: "tutorialBlock",
          content: [
            {
              type: "tutorialStep",
              attrs: { number: "준비", title: "값: 먼저 <비교>" },
              content: [
                paragraph(text("첫 단락")),
                {
                  type: "codeBlock",
                  attrs: { language: "fairyc", filename: "main.fy" },
                  content: [text("ret 1;\n")],
                },
                paragraph(text("마지막 단락")),
              ],
            },
            { type: "tutorialStep", attrs: { number: "02", title: "남길 제목" } },
          ],
        },
      ],
    };
    const result = exportDocumentToMarkdown(original);
    expect(result.markdown).toContain(":::tutorial blocks");
    expect(result.markdown).not.toContain("<비교>");
    expect(result.losses).toEqual([]);
    expect(schema.nodeFromJSON(parseMarkdownToDocument(result.markdown)).toJSON()).toEqual(
      schema.nodeFromJSON(original).toJSON(),
    );
  });

  test("preserves quoted filenames, blank line highlights, long fences and all code whitespace", () => {
    const code = "````\n  fn call() {}  \n\n}\n";
    const codeWithTildes = "~~~~\n  # comment  \n\n";
    const original: JSONContent = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: {
            language: "fairyc",
            filename: String.raw`src\내 "파일" {7} highlight=9.fy`,
            highlightLines: "3-4",
            additionLines: "2",
            deletionLines: "4",
          },
          content: [text(code)],
        },
        {
          type: "codeBlock",
          attrs: { language: "browniec", filename: "a`b.brc" },
          content: [text(codeWithTildes)],
        },
        { type: "codeBlock", attrs: { language: "patch" } },
      ],
    };
    const result = exportDocumentToMarkdown(original);
    expect(result.markdown).toMatch(/^`{5}fairyc /);
    expect(result.markdown).toContain("~~~~~browniec ");
    expect(result.markdown).toContain("highlight-exact=3-4");
    const restored = reviewMarkdownImport(result.markdown, { sanitizeCodeHighlightLines: true });
    expect(restored.diagnostics).toEqual([]);
    expect(restored.document).toEqual(original);
    expect(
      reviewMarkdownImport("~~~c {1-3}\nint main() {\n\n}\n~~~", {
        sanitizeCodeHighlightLines: true,
      }).document.content?.[0].attrs?.highlightLines,
    ).toBe("1");
  });

  test("keeps block-like literal text, escaped table pipes and inline code delimiters readable", () => {
    const original: JSONContent = {
      type: "doc",
      content: [
        paragraph(text(":::title <b> & [not a link](javascript:bad)")),
        paragraph(text("2. Literal item")),
        paragraph(text("문자 그대로 &amp; &#169; &#xA9;"), { type: "hardBreak" }, text("===")),
        paragraph({ ...text("`\\literal`"), marks: [{ type: "code" }] }),
        paragraph(text("label: body")),
      ],
    };
    const result = exportDocumentToMarkdown(original);
    expect(parseMarkdownToDocument(result.markdown)).toEqual(original);
    expect(result.markdown).not.toContain("<b>");
    expect(roundtrip("| a | b |\n| --- | --- |\n| `x\\\\|y` | a \\\\ \\| z |").losses).toEqual([]);
  });

  test("reports changed layout without serializing private or source-note contents", () => {
    const original: JSONContent = {
      type: "doc",
      attrs: {
        writingPurpose: "PRIVATE_PURPOSE",
        thoughtFragments: ["PRIVATE_FRAGMENT"],
        readingNotes: ["PRIVATE_NOTES"],
        sentenceRelations: ["PRIVATE_RELATIONS"],
      },
      content: [
        {
          type: "paragraph",
          attrs: { thoughtFragmentAnchors: ["PRIVATE_IDS"] },
          content: [
            {
              ...text("공개 문장"),
              marks: [
                { type: "relationAnchor", attrs: { id: "PRIVATE_ANCHOR" } },
                {
                  type: "sentenceSource",
                  attrs: {
                    href: "https://example.org/source",
                    label: "공개 출처",
                    excerpt: "PRIVATE_EXCERPT",
                  },
                },
                { type: "textStyle", attrs: { color: "#ed8844" } },
              ],
            },
          ],
        },
        {
          type: "dcDataTable",
          content: [
            { type: "dcDataTableCaption", content: [text("표 제목")] },
            {
              type: "dcDataTableRow",
              content: [
                { type: "dcDataTableCell", attrs: { colspan: 2 }, content: [text("표 내용")] },
              ],
            },
          ],
        },
      ],
    };
    const result = exportDocumentToMarkdown(original, true);
    expect(result.losses).toEqual([
      "privateWriting",
      "markdownInput",
      "sourceAnnotations",
      "appearance",
      "tableLayout",
    ]);
    expect(result.markdown).not.toContain("PRIVATE_");
    expect(result.markdown).toContain("[출처: 공개 출처](<https://example.org/source>)");
    expect(result.markdown).toContain("표 제목\n\n| ");
    expect(result.markdown).toContain("표 내용");
    const restored = schema.nodeFromJSON(parseMarkdownToDocument(result.markdown));
    restored.check();
  });
});
