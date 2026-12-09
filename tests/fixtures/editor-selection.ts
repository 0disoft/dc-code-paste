import type { Page } from "@playwright/test";

export async function selectEditorParagraphs(
  page: Page,
  first: number,
  last = first,
  selector = ":scope > p",
) {
  const editor = page.locator(".article-editor");
  await editor.locator(selector).nth(first).click();
  await editor.evaluate(
    (element, { first, last, selector }) => {
      (element as HTMLElement).focus({ preventScroll: true });
      const paragraphs = element.querySelectorAll(selector);
      const end = paragraphs[last]!;
      const range = document.createRange();
      range.setStart(paragraphs[first]!, 0);
      range.setEnd(end, end.childNodes.length);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    },
    { first, last, selector },
  );
}
