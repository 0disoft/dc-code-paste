import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";
import { supportedLanguages } from "../../src/lib/highlighter/catalog";

async function menu(page: Page, name: string) {
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function replaceArticle(page: Page, markdown: string) {
  await menu(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill(markdown);
  await reviewAndReplaceMarkdown(page);
}

test("downloads the reviewed Markdown and restores the article through the Markdown importer", async ({
  page,
}) => {
  const manifest: Record<string, { file: string }> = JSON.parse(
    await readFile(".svelte-kit/output/client/.vite/manifest.json", "utf8"),
  );
  const lazyChunks = [
    "src/lib/highlighter/shiki-client.ts",
    "src/lib/highlighter/grammars/fairyc.tmLanguage.json",
    "src/lib/highlighter/grammars/browniec.tmLanguage.json",
  ].map((entry) => manifest[entry].file);
  const loadedChunks = new Set<string>();
  page.on("request", (request) => {
    for (const file of lazyChunks) {
      if (new URL(request.url()).pathname.endsWith(file)) loadedChunks.add(file);
    }
  });
  await page.goto("./");
  const editor = page.locator(".article-editor");
  await expect(editor).toContainText("DC-CODE-PASTE");

  await replaceArticle(
    page,
    [
      "# 코드 사용법",
      "",
      "| 언어 | 파일 |",
      "| --- | --- |",
      "| Fairy C | demo.fy |",
      "",
      ":::tip",
      "본문은 공개 문장입니다.",
      ":::",
      "",
      '```fy filename="샘플 파일.fy" {1} add=2 delete=3',
      "fn demo() {",
      "  return 0;",
      "}",
      "```",
      "",
      "```brc",
      "module brownie_alias;",
      "```",
    ].join("\n"),
  );
  const code = editor.locator("pre > code");
  await expect(code).toHaveCount(2);
  await code.first().click();
  const language = page.getByLabel("코드 언어", { exact: true });
  await expect(language).toHaveValue("fairyc");
  for (const { id, label } of supportedLanguages) {
    await expect(language.locator('option[value="' + id + '"]')).toHaveText(label);
  }
  expect(loadedChunks.size).toBe(0);

  await menu(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill("PRIVATE_UNAPPLIED_MARKDOWN");
  await page.getByRole("button", { name: "Markdown 닫기", exact: true }).click();
  await menu(page, "Markdown 내보내기");
  const dialog = page.getByRole("dialog", { name: "Markdown 내보내기" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Markdown 파일에서 달라지는 내용" })).toContainText(
    "본문에 적용하지 않은",
  );
  const preview = dialog.getByRole("textbox", { name: "Markdown 내보내기 미리보기" });
  await expect(preview).toHaveValue(
    /```fairyc filename-json="샘플 파일\.fy" highlight-exact=1 add=2 delete=3/,
  );
  await expect(preview).not.toHaveValue(/PRIVATE_UNAPPLIED_MARKDOWN/);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Markdown 파일 저장" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^dc-code-paste-.*\.md$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  const downloaded = await readFile(path!, "utf8");
  expect(downloaded).toBe(await preview.inputValue());
  await dialog.getByRole("button", { name: "Markdown 내보내기 닫기" }).click();
  await expect(page.getByRole("button", { name: "더보기 메뉴", exact: true })).toBeFocused();

  await replaceArticle(page, "# 다른 초안");
  await replaceArticle(page, downloaded);
  await expect(editor.getByRole("heading", { name: "코드 사용법" })).toBeVisible();
  await expect(editor.locator("td").last()).toHaveText("demo.fy");
  await expect(editor).toContainText("본문은 공개 문장입니다.");
  await expect(code.nth(0)).toHaveClass("language-fairyc");
  await expect(code.nth(1)).toHaveClass("language-browniec");

  await menu(page, "Markdown 내보내기");
  await expect(preview).toHaveValue(downloaded);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  expect(loadedChunks.size).toBe(0);
  await menu(page, "HTML 원문 보기");
  await expect(page.getByLabel("복사용 HTML 원문", { exact: true })).toHaveValue(/샘플 파일\.fy/);
  await expect(page.getByLabel("복사용 HTML 원문", { exact: true })).toHaveValue(/brownie_alias/);
  expect([...loadedChunks].sort()).toEqual([...lazyChunks].sort());
});
