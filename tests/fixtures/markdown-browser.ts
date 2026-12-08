import { expect, type Page } from "@playwright/test";

export async function reviewMarkdown(page: Page) {
  await page.getByRole("button", { name: "Markdown 검토하기", exact: true }).click();
}

export async function reviewAndReplaceMarkdown(page: Page) {
  await reviewMarkdown(page);
  await page.getByRole("button", { name: "현재 글 교체", exact: true }).click();
  await expect(page.getByLabel("Markdown 원문", { exact: true })).toHaveCount(0);
}
