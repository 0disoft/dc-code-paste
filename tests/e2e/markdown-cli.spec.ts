import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openReadyEditor } from "../fixtures/editor-browser";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";

test("converts the same reviewed Markdown to byte-identical web and CLI HTML", async ({ page }) => {
  const fixture = [
    "# 변환 비교",
    "",
    "**굵은 본문**과 [링크](https://example.com/).",
    "",
    '```fy filename="main.fy" {2} add=3',
    "fn i32 main() {",
    "  return 0;",
    "}",
    "```",
  ].join("\n");
  const html = execFileSync("bun", ["scripts/markdown-to-dc.ts", "-"], {
    input: fixture,
    encoding: "utf8",
  });
  expect(html).toContain("main.fy");

  const editor = await openReadyEditor(page);
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  await page.getByLabel("Markdown 원문").fill(fixture);
  await reviewAndReplaceMarkdown(page);
  async function openHtml() {
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "HTML 원문 보기", exact: true }).click();
    return page.getByLabel("복사용 HTML 원문", { exact: true });
  }
  await expect(await openHtml()).toHaveValue(html);

  await page.getByRole("button", { name: "글쓰기", exact: true }).click();
  await editor.locator("pre").click();
  await page.getByText("세부 설정", { exact: true }).click();
  await page.getByLabel("코드 테마", { exact: true }).selectOption("github-dark");
  await page.getByLabel("코드 글자 크기", { exact: true }).selectOption("17px");
  await page.getByLabel("줄번호", { exact: true }).check();
  const customized = execFileSync(
    "bun",
    [
      "scripts/markdown-to-dc.ts",
      "-",
      "--theme",
      "github-dark",
      "--code-size",
      "17px",
      "--line-numbers",
    ],
    { input: fixture, encoding: "utf8" },
  );
  expect(customized).not.toBe(html);
  await expect(await openHtml()).toHaveValue(customized);
});
