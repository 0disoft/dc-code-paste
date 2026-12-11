import { describe, expect, it } from "vitest";
import {
  parseMarkdownInline,
  parseMarkdownToDocument,
  reviewMarkdownImport,
} from "../../src/lib/editor/markdown-import";

describe("markdown import", () => {
  it("resolves forward references in prose and nested blocks without turning them into link boxes", () => {
    const { document, diagnostics } = reviewMarkdownImport(
      [
        "문서 안내",
        "=========",
        "",
        "[가이드][ D  O C ] · [두번째][] · [두번째]",
        "",
        "- 상위 항목",
        "  1. [**하위 안내**][d o c]",
        "     이어지는 문장",
        "",
        ":::tip",
        "[블록 안내][d o c]",
        ":::",
        "",
        "[d o c]: <https://example.com/guide>",
        "[두번째]: https://example.com/quick",
      ].join("\n"),
    );

    expect(diagnostics).toEqual([]);
    expect(document.content?.map(({ type }) => type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "tipBox",
    ]);
    const prose = document.content?.[1]?.content;
    expect(prose?.flatMap((node) => node.marks?.map((mark) => mark.attrs?.href) ?? [])).toEqual([
      "https://example.com/guide",
      "https://example.com/quick",
      "https://example.com/quick",
    ]);
    const nested = document.content?.[2]?.content?.[0]?.content?.[1];
    expect(nested?.type).toBe("orderedList");
    expect(
      nested?.content?.[0]?.content?.[0]?.content?.[0]?.marks?.map(({ type }) => type),
    ).toEqual(["link", "bold"]);
    expect(document.content?.[3]?.content?.[0]?.content?.[0]?.marks?.[0]?.attrs?.href).toBe(
      "https://example.com/guide",
    );
  });

  it("records degradation ranges and associates nested warnings with their preview block", () => {
    const source = [
      "# 문서",
      "",
      "> 첫 줄",
      "> ![그림](https://example.com/image.png)",
      "",
      "<div>",
      "원문 HTML",
      "</div>",
      "",
      "[^note]: 각주 본문",
    ].join("\r\n");
    const { entries, document } = reviewMarkdownImport(source);
    expect(
      entries.map(({ diagnostic, location }) => [
        diagnostic.line,
        location.endLine,
        location.blockIndex,
        diagnostic.message,
      ]),
    ).toEqual([
      [3, 4, 1, expect.stringContaining("이미지")],
      [6, 8, 2, expect.stringContaining("HTML")],
      [10, 10, 3, expect.stringContaining("각주")],
    ]);
    expect(document.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe(
      "첫 줄 그림 · https://example.com/image.png",
    );
    expect(document.content?.[2]?.content?.[0]?.text).toBe("<div>");
    expect(document.content?.[3]?.content?.[0]?.text).toBe("[^note]: 각주 본문");
  });

  it("reports original line numbers inside quotes and callouts without treating code as Markdown", () => {
    const source = [
      "# 진단",
      "",
      "> :::tip",
      "> label: 참고",
      ">",
      "> ```mystery",
      "> :::does-not-open-in-code",
      "> ```",
      "> :::",
      "",
      "```fy",
      "test",
      "```",
      "",
      ":::summary",
      "닫히지 않은 요약",
    ].join("\r\n");
    const review = reviewMarkdownImport(source, { defaultLanguage: "c" });
    expect(review.diagnostics).toEqual([
      { line: 6, severity: "warning", message: expect.stringContaining("mystery") },
      { line: 15, severity: "error", message: expect.stringContaining("닫히지 않은 :::") },
    ]);
    expect(review.document).toEqual(parseMarkdownToDocument(source, { defaultLanguage: "c" }));
    expect(review.document.content?.[2]?.attrs?.language).toBe("fairyc");
  });

  it("reports partial table and button conversions while building the same document", () => {
    const source = [
      "| 제목 | 설명 |",
      "| :--- | ---: |",
      "| 하나 | 둘 | 셋 |",
      "",
      ":::cta",
      "[문서](https://example.com/docs)",
      "링크 없는 버튼",
      ":::",
      "",
      "- [x] 할 일",
    ].join("\n");
    const review = reviewMarkdownImport(source);
    expect(review.diagnostics.map(({ line }) => line)).toEqual([1, 2, 7, 10]);
    expect(review.diagnostics.every(({ severity }) => severity === "warning")).toBe(true);
    expect(review.document).toEqual(parseMarkdownToDocument(source));
  });
  it.each(["첫째  \n둘째", "첫째\\\n둘째"])(
    "keeps explicit paragraph line breaks in %s",
    (markdown) => {
      expect(parseMarkdownToDocument(markdown).content?.[0]?.content).toEqual([
        { type: "text", text: "첫째" },
        { type: "hardBreak" },
        { type: "text", text: "둘째" },
      ]);
    },
  );

  it("keeps line breaks inside inline emphasis and links", () => {
    const content = parseMarkdownToDocument("**첫째  \n둘째** [셋째\\\n넷째](https://example.com)")
      .content?.[0]?.content;
    expect(content?.map((node) => node.type)).toEqual([
      "text",
      "hardBreak",
      "text",
      "text",
      "text",
      "hardBreak",
      "text",
    ]);
    expect(content?.[0]?.marks).toEqual([{ type: "bold" }]);
    expect(content?.[2]?.marks).toEqual([{ type: "bold" }]);
    expect(content?.[4]?.marks?.[0]?.attrs?.href).toBe("https://example.com/");
    expect(content?.[6]?.marks?.[0]?.attrs?.href).toBe("https://example.com/");
  });

  it("keeps explicit line breaks inside lists, quotes and callouts", () => {
    const content = parseMarkdownToDocument(
      "- 첫째  \n  둘째\n\n> 셋째\\\n> 넷째\n\n:::tip\n다섯째  \n여섯째\n:::",
    ).content;
    for (const paragraph of [
      content?.[0]?.content?.[0]?.content?.[0],
      content?.[1]?.content?.[0],
      content?.[2]?.content?.[0],
    ]) {
      expect(paragraph?.content?.map((node) => node.type)).toEqual(["text", "hardBreak", "text"]);
    }
  });

  it("keeps soft wraps and code span line endings from becoming explicit breaks", () => {
    expect(parseMarkdownToDocument("첫째 \n  둘째").content?.[0]?.content).toEqual([
      { type: "text", text: "첫째 둘째" },
    ]);
    expect(parseMarkdownToDocument("`첫째\\\n둘째`").content?.[0]?.content).toEqual([
      { type: "text", text: "첫째\\ 둘째", marks: [{ type: "code" }] },
    ]);
    expect(parseMarkdownToDocument("끝\\\n\n다음").content?.[0]?.content).toEqual([
      { type: "text", text: "끝\\" },
    ]);
  });

  it("keeps literal pipes in soft-wrapped paragraphs and list items", () => {
    const prose = parseMarkdownToDocument("첫 줄\nA | B\n둘째 줄");
    const list = parseMarkdownToDocument("- 첫 줄\n  A | B\n  둘째 줄");
    const paragraph = {
      type: "paragraph",
      content: [{ type: "text", text: "첫 줄 A | B 둘째 줄" }],
    };
    expect(prose.content).toEqual([paragraph]);
    expect(list.content?.[0]?.content?.[0]?.content).toEqual([paragraph]);
  });

  it("recognizes a table directly after a paragraph inside or outside a list", () => {
    const prose = parseMarkdownToDocument("첫 줄\n| A | B |\n| --- | --- |\n| a | b |");
    const list = parseMarkdownToDocument("- 첫 줄\n  | A | B |\n  | --- | --- |\n  | a | b |");
    expect(prose.content?.map(({ type }) => type)).toEqual(["paragraph", "dcDataTable"]);
    expect(list.content?.[0]?.content?.[0]?.content?.map(({ type }) => type)).toEqual([
      "paragraph",
      "dcDataTable",
    ]);
  });

  it("keeps literal underscores and escaped delimiters while parsing nested emphasis", () => {
    expect(parseMarkdownInline("foo_bar_baz \\*literal\\*")).toEqual([
      { type: "text", text: "foo_bar_baz *literal*" },
    ]);
    expect(parseMarkdownInline("**strong *nested***")).toEqual([
      { type: "text", text: "strong ", marks: [{ type: "bold" }] },
      { type: "text", text: "nested", marks: [{ type: "bold" }, { type: "italic" }] },
    ]);
    expect(parseMarkdownInline("*italic **strong***")).toEqual([
      { type: "text", text: "italic ", marks: [{ type: "italic" }] },
      { type: "text", text: "strong", marks: [{ type: "italic" }, { type: "bold" }] },
    ]);
    expect(parseMarkdownInline("__strong__ and _emphasis_")?.map((node) => node.marks)).toEqual([
      [{ type: "bold" }],
      undefined,
      [{ type: "italic" }],
    ]);
  });

  it("keeps balanced parentheses inside inline link destinations", () => {
    const nodes = parseMarkdownInline("[docs](https://example.com/a_(b))");
    expect(nodes?.[0]?.text).toBe("docs");
    expect(nodes?.[0]?.marks?.[0]?.attrs?.href).toBe("https://example.com/a_(b)");
  });
  it("keeps escaped table pipes, empty cells, and overflow columns", () => {
    const table = parseMarkdownToDocument(
      ["| A\\|B | C |", "| --- | --- |", "| x\\|y | |", "| 1 | 2 | 3 |"].join("\n"),
    ).content?.[0];

    expect(table?.type).toBe("dcDataTable");
    expect(table?.content?.map((row) => row.content?.length)).toEqual([3, 3, 3]);
    expect(table?.content?.[0]?.content?.[0]?.content?.[0]?.text).toBe("A|B");
    expect(table?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe("x|y");
    expect(table?.content?.[1]?.content?.[1]?.content).toBeUndefined();
    expect(table?.content?.[2]?.content?.[2]?.content?.[0]?.text).toBe("3");
  });

  it.each([
    { position: "first", before: [] },
    { position: "middle", before: ["| before | row |"] },
  ])("keeps delimiter-shaped data in the $position body row", ({ before }) => {
    const { document, diagnostics } = reviewMarkdownImport(
      ["| A | B |", "| --- | --- |", ...before, "| --- | --- |", "| after | row |"].join("\n"),
    );

    expect(diagnostics).toEqual([]);
    expect(document.content?.map(({ type }) => type)).toEqual(["dcDataTable"]);
    const rows = document.content?.[0]?.content;
    expect(rows).toHaveLength(before.length + 3);
    expect(rows?.at(-2)?.content?.map((cell) => cell.content?.[0]?.text)).toEqual(["---", "---"]);
    expect(rows?.at(-1)?.content?.map((cell) => cell.content?.[0]?.text)).toEqual(["after", "row"]);
  });

  it("recognizes tilde and long fences without consuming shorter inner fences", () => {
    const content = parseMarkdownToDocument(
      ["~~~~javascript", "```", ":::", "~~~~", "````python", "```", "````", "## 다음"].join("\n"),
    ).content;

    expect(content?.map((node) => node.type)).toEqual(["codeBlock", "codeBlock", "sectionHeading"]);
    expect(content?.[0]?.content?.[0]?.text).toBe("```\n:::");
    expect(content?.[1]?.content?.[0]?.text).toBe("```");
  });

  it("does not close a custom block on markers inside its code fence", () => {
    const markdown = [":::tip", "~~~javascript", ":::", "~~~", "본문 내용", ":::"].join("\n");
    const { diagnostics, document } = reviewMarkdownImport(markdown);
    expect(diagnostics).toEqual([]);
    const callout = document.content?.[0];
    expect(callout?.content?.map((node) => node.type)).toEqual(["codeBlock", "paragraph"]);
    expect(callout?.content?.[0]?.content?.[0]?.text).toBe(":::");
  });
  it("turns markdown headings, inline code, and links into editor JSON", () => {
    expect(
      parseMarkdownToDocument(
        [
          "# Markdown 강의",
          "",
          "본문에서 `ios::sync_with_stdio(false)`를 쓰고 [cppreference](https://en.cppreference.com)를 건다.",
          "",
          "## 사용 방법",
        ].join("\n"),
      ),
    ).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Markdown 강의" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "본문에서 " },
            {
              type: "text",
              text: "ios::sync_with_stdio(false)",
              marks: [{ type: "code" }],
            },
            { type: "text", text: "를 쓰고 " },
            {
              type: "text",
              text: "cppreference",
              marks: [
                {
                  type: "link",
                  attrs: {
                    href: "https://en.cppreference.com/",
                    target: "_blank",
                    rel: "noopener noreferrer",
                  },
                },
              ],
            },
            { type: "text", text: "를 건다." },
          ],
        },
        {
          type: "sectionHeading",
          content: [{ type: "text", text: "사용 방법" }],
        },
      ],
    });
  });

  it("turns lists and fenced code blocks into editor JSON", () => {
    const document = parseMarkdownToDocument(
      [
        "- 입력 크기를 먼저 본다.",
        "- 반복 횟수를 본다.",
        "",
        "1. 기본 코드로 맞춘다.",
        "2. 병목을 확인한다.",
        "",
        "```ts",
        "const value = 1;",
        "```",
      ].join("\n"),
    );

    expect(document.content?.[0]).toEqual({
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "입력 크기를 먼저 본다." }] },
          ],
        },
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "반복 횟수를 본다." }] }],
        },
      ],
    });
    expect(document.content?.[1]?.type).toBe("orderedList");
    expect(document.content?.[2]).toEqual({
      type: "codeBlock",
      attrs: { language: "typescript" },
      content: [{ type: "text", text: "const value = 1;" }],
    });
  });

  it("keeps inline formatting inside markdown list items", () => {
    expect(
      parseMarkdownToDocument(
        [
          "- **굵게** 표시하고 [문서](https://example.com/docs)를 연결한다.",
          "- `channel` 값을 확인한다.",
        ].join("\n"),
      ).content?.[0],
    ).toEqual({
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "굵게", marks: [{ type: "bold" }] },
                { type: "text", text: " 표시하고 " },
                {
                  type: "text",
                  text: "문서",
                  marks: [
                    {
                      type: "link",
                      attrs: {
                        href: "https://example.com/docs",
                        target: "_blank",
                        rel: "noopener noreferrer",
                      },
                    },
                  ],
                },
                { type: "text", text: "를 연결한다." },
              ],
            },
          ],
        },
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "channel", marks: [{ type: "code" }] },
                { type: "text", text: " 값을 확인한다." },
              ],
            },
          ],
        },
      ],
    });
  });

  it("turns GitHub-flavored markdown tables into data table nodes", () => {
    expect(
      parseMarkdownToDocument(
        [
          "| 설정 항목 | 추천값 | 효과 |",
          "| --- | --- | --- |",
          "| 화면 밝기 | 자동 밝기 또는 40% 이하 | 최대 20% 절약 |",
          "| 배터리 절약 모드 | **항상 켜기** | 백그라운드 소모 감소 |",
        ].join("\n"),
      ).content?.[0],
    ).toEqual({
      type: "dcDataTable",
      content: [
        {
          type: "dcDataTableRow",
          content: [
            {
              type: "dcDataTableCell",
              attrs: { header: true },
              content: [{ type: "text", text: "설정 항목" }],
            },
            {
              type: "dcDataTableCell",
              attrs: { header: true },
              content: [{ type: "text", text: "추천값" }],
            },
            {
              type: "dcDataTableCell",
              attrs: { header: true },
              content: [{ type: "text", text: "효과" }],
            },
          ],
        },
        {
          type: "dcDataTableRow",
          content: [
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "화면 밝기" }],
            },
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "자동 밝기 또는 40% 이하" }],
            },
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "최대 20% 절약" }],
            },
          ],
        },
        {
          type: "dcDataTableRow",
          content: [
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "배터리 절약 모드" }],
            },
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "항상 켜기", marks: [{ type: "bold" }] }],
            },
            {
              type: "dcDataTableCell",
              content: [{ type: "text", text: "백그라운드 소모 감소" }],
            },
          ],
        },
      ],
    });
  });

  it("keeps diff and patch code fences as diff-style code blocks", () => {
    expect(
      parseMarkdownToDocument(["```patch", "-old", "+new", "```"].join("\n")).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "patch" },
      content: [{ type: "text", text: "-old\n+new" }],
    });

    expect(
      parseMarkdownToDocument(["```diff", "-old", "+new", "```"].join("\n")).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "diff" },
      content: [{ type: "text", text: "-old\n+new" }],
    });
  });

  it("normalizes assembly code fence aliases", () => {
    for (const fence of ["asm", "assembly", "nasm", "yasm"]) {
      expect(
        parseMarkdownToDocument(["```" + fence, "mov eax, 1", "```"].join("\n")).content?.[0],
      ).toEqual({
        type: "codeBlock",
        attrs: { language: "asm" },
        content: [{ type: "text", text: "mov eax, 1" }],
      });
    }
  });

  it("normalizes data and query code fence aliases", () => {
    expect(
      parseMarkdownToDocument(["```yml", "enabled: true", "```"].join("\n")).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "yaml" },
      content: [{ type: "text", text: "enabled: true" }],
    });

    for (const fence of ["mysql", "postgres", "sqlite"]) {
      expect(
        parseMarkdownToDocument(["```" + fence, "select * from posts", "```"].join("\n"))
          .content?.[0],
      ).toEqual({
        type: "codeBlock",
        attrs: { language: "sql" },
        content: [{ type: "text", text: "select * from posts" }],
      });
    }
  });

  it("normalizes markdown and mermaid code fence aliases", () => {
    for (const fence of ["md", "markdown", "mdx"]) {
      expect(
        parseMarkdownToDocument(["```" + fence, "# 제목", "```"].join("\n")).content?.[0],
      ).toEqual({
        type: "codeBlock",
        attrs: { language: "markdown" },
        content: [{ type: "text", text: "# 제목" }],
      });
    }

    for (const fence of ["mmd", "mermaid"]) {
      expect(
        parseMarkdownToDocument(["```" + fence, "graph TD", "```"].join("\n")).content?.[0],
      ).toEqual({
        type: "codeBlock",
        attrs: { language: "mermaid" },
        content: [{ type: "text", text: "graph TD" }],
      });
    }
  });

  it("keeps fenced code line highlight metadata", () => {
    expect(
      parseMarkdownToDocument(
        ["```ts {2, 4-5}", "const a = 1;", "const b = 2;", "const c = 3;", "```"].join("\n"),
      ).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "typescript", highlightLines: "2,4-5" },
      content: [{ type: "text", text: "const a = 1;\nconst b = 2;\nconst c = 3;" }],
    });
  });

  it("can drop decorative blank and closing lines from fenced code highlights", () => {
    expect(
      parseMarkdownToDocument(
        [
          '```cpp {6-7,11} title="cpp_vector.cpp"',
          "#include <vector>",
          "#include <iostream>",
          "",
          "int main() {",
          "    std::vector<int> v;",
          "    v.push_back(10);",
          "    v.push_back(20);",
          "",
          "    int* p = new int(5);",
          "    delete p;",
          "",
          "    std::cout << v[0] << std::endl;",
          "    return 0;",
          "}",
          "```",
        ].join("\n"),
        { sanitizeCodeHighlightLines: true },
      ).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "cpp", highlightLines: "6-7", filename: "cpp_vector.cpp" },
      content: [
        {
          type: "text",
          text: [
            "#include <vector>",
            "#include <iostream>",
            "",
            "int main() {",
            "    std::vector<int> v;",
            "    v.push_back(10);",
            "    v.push_back(20);",
            "",
            "    int* p = new int(5);",
            "    delete p;",
            "",
            "    std::cout << v[0] << std::endl;",
            "    return 0;",
            "}",
          ].join("\n"),
        },
      ],
    });

    expect(
      parseMarkdownToDocument(
        [
          '```rust {4-5,9} title="rust_vec.rs"',
          "fn main() {",
          "    let mut v = Vec::new();",
          "    v.push(10);",
          "    v.push(20);",
          "    // Box는 scope를 벗어나면 자동 해제",
          "    let p = Box::new(5);",
          "",
          '    println!("{}", v[0]);',
          "}",
          "```",
        ].join("\n"),
        { sanitizeCodeHighlightLines: true },
      ).content?.[0],
    ).toMatchObject({
      attrs: { language: "rust", highlightLines: "4-5", filename: "rust_vec.rs" },
    });
  });

  it("keeps fenced code filename metadata", () => {
    expect(
      parseMarkdownToDocument(
        ['```ts {2} title="vite.config.ts"', "export default {};", "const value = 1;", "```"].join(
          "\n",
        ),
      ).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: { language: "typescript", highlightLines: "2", filename: "vite.config.ts" },
      content: [{ type: "text", text: "export default {};\nconst value = 1;" }],
    });
  });

  it("keeps fenced code addition and deletion metadata", () => {
    expect(
      parseMarkdownToDocument(
        [
          '```cpp {5-6} add=7 delete=2 title="main.cpp"',
          "#include <iostream>",
          "using namespace std;",
          "",
          "int main() {",
          "  ios::sync_with_stdio(false);",
          "  cin.tie(nullptr);",
          "}",
          "```",
        ].join("\n"),
      ).content?.[0],
    ).toEqual({
      type: "codeBlock",
      attrs: {
        language: "cpp",
        highlightLines: "5-6",
        additionLines: "7",
        deletionLines: "2",
        filename: "main.cpp",
      },
      content: [
        {
          type: "text",
          text: [
            "#include <iostream>",
            "using namespace std;",
            "",
            "int main() {",
            "  ios::sync_with_stdio(false);",
            "  cin.tie(nullptr);",
            "}",
          ].join("\n"),
        },
      ],
    });
  });

  it("turns standalone links into link boxes", () => {
    expect(
      parseMarkdownToDocument(
        ["[원문 보기](https://example.com/archive)", "", "https://example.com/raw"].join("\n"),
      ).content,
    ).toEqual([
      {
        type: "linkBox",
        attrs: { href: "https://example.com/archive" },
        content: [{ type: "paragraph", content: [{ type: "text", text: "원문 보기" }] }],
      },
      {
        type: "linkBox",
        attrs: { href: "https://example.com/raw" },
        content: [
          { type: "paragraph", content: [{ type: "text", text: "https://example.com/raw" }] },
        ],
      },
    ]);
  });

  it("turns LLM authoring blocks into editor design nodes", () => {
    const document = parseMarkdownToDocument(
      [
        ":::hero",
        "label: GUIDE",
        "빠른 입출력",
        "병목을 먼저 좁힌다.",
        ":::",
        "",
        ":::summary",
        "label: 빠른 체크",
        "- 입력 크기를 본다.",
        "- 출력 횟수를 본다.",
        ":::",
        "",
        ":::tip",
        "label: 습관",
        "color: #22c55e",
        "반복문 안에서는 `endl`을 피한다.",
        ":::",
        "",
        ":::comparison",
        "Before: endl을 반복해서 쓴다.",
        "After: \\n을 쓰고 마지막에만 flush한다.",
        ":::",
        "",
        ":::references",
        "- [cppreference](https://en.cppreference.com)",
        ":::",
        "",
        ":::cta vertical",
        "- GitHub: https://github.com/0disoft/dc-code-paste",
        ":::",
      ].join("\n"),
    );

    expect(document.content?.map((node) => node.type)).toEqual([
      "heroBlock",
      "summaryBox",
      "tipBox",
      "comparisonBlock",
      "referenceList",
      "ctaGroup",
    ]);
    expect(document.content?.[0]?.attrs).toEqual({ label: "GUIDE" });
    expect(document.content?.[1]?.attrs).toEqual({ label: "빠른 체크" });
    expect(document.content?.[1]?.content?.[0]?.type).toBe("summaryItem");
    expect(document.content?.[2]?.attrs).toEqual({ label: "습관", toneColor: "#22c55e" });
    expect(document.content?.[2]?.content?.[0]?.type).toBe("paragraph");
    expect(document.content?.[3]?.content?.map((node) => node.type)).toEqual([
      "comparisonColumn",
      "comparisonColumn",
    ]);
    expect(document.content?.[4]?.content?.[0]?.attrs).toEqual({
      href: "https://en.cppreference.com/",
    });
    expect(document.content?.[4]?.content?.[0]?.content?.[0]).toEqual({
      type: "text",
      text: "cppreference",
    });
    expect(document.content?.[5]?.attrs).toEqual({ layout: "vertical" });
  });

  it("keeps unsupported inline links as plain text", () => {
    expect(parseMarkdownInline("[bad](javascript:alert)")).toEqual([
      { type: "text", text: "[bad](javascript:alert)" },
    ]);
  });

  it("keeps nested quotes as nested blocks", () => {
    expect(
      parseMarkdownToDocument(["> 바깥 인용", ">> 안쪽 인용"].join("\n")).content?.[0],
    ).toEqual({
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "바깥 인용" }],
        },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "안쪽 인용" }] }],
        },
      ],
    });
  });

  it("keeps nested lists and the ordered starting number", () => {
    const list = parseMarkdownToDocument(
      ["7. 먼저", "   - 하위 항목", "   - 다음 하위 항목", "8. 다음"].join("\n"),
    ).content?.[0];
    expect(list?.type).toBe("orderedList");
    expect(list?.attrs).toEqual({ start: 7 });
    expect(list?.content).toHaveLength(2);
    expect(list?.content?.[0]?.content?.[1]?.type).toBe("bulletList");
    expect(list?.content?.[0]?.content?.[1]?.content?.[1]?.content?.[0]?.content?.[0]?.text).toBe(
      "다음 하위 항목",
    );
  });

  it("does not absorb the rest of the document when a custom block is not closed", () => {
    expect(
      parseMarkdownToDocument([":::tip", "닫히지 않은 블록", "", "## 다음 제목"].join("\n"))
        .content,
    ).toEqual([
      {
        type: "paragraph",
        content: [{ type: "text", text: ":::tip 닫히지 않은 블록" }],
      },
      {
        type: "sectionHeading",
        content: [{ type: "text", text: "다음 제목" }],
      },
    ]);
  });

  it("detects unclosed custom blocks without flagging fenced code", () => {
    expect(reviewMarkdownImport(":::tip\n닫히지 않은 블록").diagnostics).toEqual([
      { line: 1, severity: "error", message: expect.stringContaining("닫히지 않은 :::") },
    ]);
    expect(reviewMarkdownImport(":::tip\n닫힌 블록\n:::").diagnostics).toEqual([]);
    expect(reviewMarkdownImport("```markdown\n:::tip\n코드 안의 텍스트\n```").diagnostics).toEqual(
      [],
    );
  });
});
