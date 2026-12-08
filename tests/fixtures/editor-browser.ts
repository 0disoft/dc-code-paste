import type { Page } from "@playwright/test";

export async function openReadyEditor(page: Page) {
  await page.goto("./");
  const editor = page.locator(".editor-surface:not([inert]) .article-editor");
  const failure = page.locator(".canvas-notice[role='alert']");
  await editor.or(failure).waitFor({ state: "visible" });
  if (await failure.isVisible()) {
    throw new Error((await failure.innerText()).trim());
  }
  return editor;
}
