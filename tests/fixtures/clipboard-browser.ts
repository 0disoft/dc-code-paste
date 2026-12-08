import { expect, type Locator } from "@playwright/test";

export async function pasteRichText(target: Locator, html: string, plain: string) {
  const handled = await target.evaluate(
    (element, payload) => {
      const data = new DataTransfer();
      data.setData("text/html", payload.html);
      data.setData("text/plain", payload.plain);
      const event = new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      });
      // Firefox can substitute an empty clipboard for the synthetic event.
      if (
        event.clipboardData?.getData("text/html") !== payload.html ||
        event.clipboardData?.getData("text/plain") !== payload.plain
      ) {
        Object.defineProperty(event, "clipboardData", { value: data });
      }
      element.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { html, plain },
  );
  expect(handled).toBe(true);
}
