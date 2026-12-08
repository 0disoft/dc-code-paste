import { expect, test } from "vitest";
import { highlightCodeTokens } from "#lib/editor/code-block-highlight.ts";
import { reviewMarkdownImport } from "#lib/editor/markdown-import.ts";
import {
  languageDefinition,
  resolveMarkdownLanguage,
  supportedLanguageGroups,
  supportedLanguages,
} from "#lib/highlighter/catalog.ts";
import { highlightForDcHtml } from "#lib/highlighter/shiki-client.ts";

test("registered selector IDs and case-insensitive fence names are unique", () => {
  expect(supportedLanguageGroups.flatMap((group) => group.languages)).toEqual(supportedLanguages);
  const fences = supportedLanguages.flatMap(({ id }) => [
    id,
    ...(languageDefinition(id).aliases ?? []),
  ]);
  expect(new Set(fences).size).toBe(fences.length);
  expect(resolveMarkdownLanguage("__unknown__")).toBeUndefined();
  expect(resolveMarkdownLanguage(" constructor ")).toBeUndefined();
});

test.each(supportedLanguages)(
  "$label works in Markdown and HTML",
  async ({ id }) => {
    for (const fence of [id, ...(languageDefinition(id).aliases ?? [])]) {
      const { document, diagnostics } = reviewMarkdownImport(
        "```" + fence.toUpperCase() + "\n" + "sample123" + "\n```",
      );
      expect(diagnostics).toEqual([]);
      expect(document.content?.[0].attrs?.language).toBe(id);
    }
    const html = await highlightForDcHtml("sample123", {
      language: id,
      theme: "github-dark",
      showBackground: false,
      showLineNumbers: false,
    });
    expect(html.replace(/<[^>]+>/g, "")).toBe("sample123");
    expect(html).toContain('data-dc-code=""');
  },
  20_000,
);

test.each([
  ["fairyc", "fn example() {} // marker", "fn"],
  ["browniec", "fn example() {} // marker", "fn"],
  ["jsx", "const ui = <Item />; // marker", "const"],
  ["sql", "select field -- marker", "select"],
  ["asm", "mov ax, bx ; marker", "mov"],
])("%s uses its registered lightweight editing rules", (language, source, keyword) => {
  const tokens = highlightCodeTokens(source, language);
  expect(
    tokens
      .filter((token) => token.kind === "keyword")
      .map((token) => source.slice(token.from, token.to)),
  ).toContain(keyword);
  expect(tokens.some((token) => token.kind === "comment")).toBe(true);
});
