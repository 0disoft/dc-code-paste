import type { Page } from "@playwright/test";

export async function selectEditorParagraphs(page: Page, first: number, last = first) {
  const editor = page.locator(".article-editor");
  await editor.locator(":scope > p").nth(first).click();
  await editor.evaluate(
    (element, { first, last }) => {
      (element as HTMLElement).focus({ preventScroll: true });
      const paragraphs = element.querySelectorAll(":scope > p");
      const end = paragraphs[last]!;
      const range = document.createRange();
      range.setStart(paragraphs[first]!, 0);
      range.setEnd(end, end.childNodes.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    },
    { first, last },
  );
}
