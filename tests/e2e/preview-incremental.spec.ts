import { expect, test } from "@playwright/test";
import { openReadyEditor } from "../fixtures/editor-browser.ts";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser.ts";

type PreviewProbe = { changed: Element; anchor: Element; top: number; table: Element };

test("patches edited preview blocks in place and assembles the same HTML for copying", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1487, height: 850 });
  const editor = await openReadyEditor(page);
  expect(
    await page.evaluate(() => performance.getEntriesByType("measure").map(({ name }) => name)),
  ).toEqual(
    expect.arrayContaining([
      "dc-code-paste:draft-restore",
      "dc-code-paste:editor-create",
      "dc-code-paste:editor-ready",
    ]),
  );
  await page.getByRole("button", { name: "Markdown 가져오기", exact: true }).click();
  await page
    .getByLabel("Markdown 원문")
    .fill(
      [
        "CHANGED BEFORE",
        '~~~js title="sample.js"\nconst value = 42;\n~~~',
        ...Array.from({ length: 90 }, (_, index) => `Untouched paragraph ${index}`),
      ].join("\n\n"),
    );
  await reviewAndReplaceMarkdown(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const surface = page.locator(".preview-surface");
  const anchor = surface.getByText("Untouched paragraph 40", { exact: true });
  await expect(anchor).toBeAttached();
  await expect
    .poll(() =>
      page.evaluate(() => performance.getEntriesByName("dc-code-paste:first-preview").length),
    )
    .toBe(1);
  await anchor.evaluate((element) => {
    const surface = element.closest(".preview-surface")!;
    const scroll = element.closest<HTMLElement>(".canvas-scroll")!;
    scroll.scrollTop +=
      element.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 14;
    (window as Window & { previewProbe?: PreviewProbe }).previewProbe = {
      changed: surface.querySelector("table > tbody > tr > td")!.firstElementChild!,
      table: surface.querySelector("table")!,
      anchor: element,
      top: element.getBoundingClientRect().top,
    };
  });

  await page.getByRole("button", { name: "글쓰기", exact: true }).click();
  await editor.getByText("CHANGED BEFORE", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.insertText(`CHANGED AFTER ${"with more text ".repeat(180)}`.trim());
  await expect(editor).toContainText("CHANGED AFTER");
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await expect(surface).toContainText("CHANGED AFTER");
  const retained = await anchor.evaluate((element) => {
    const probe = (window as Window & { previewProbe?: PreviewProbe }).previewProbe!;
    return {
      sameAnchor: element === probe.anchor,
      sameTable: element.closest(".preview-surface")?.querySelector("table") === probe.table,
      replaced: !probe.changed.isConnected,
      scrollShift: Math.abs(element.getBoundingClientRect().top - probe.top),
    };
  });
  expect(retained).toMatchObject({ sameAnchor: true, sameTable: true, replaced: true });
  expect(retained.scrollShift).toBeLessThan(3);

  const rendered = await surface.evaluate((element) => element.innerHTML);
  await page.getByRole("button", { name: "HTML", exact: true }).click();
  const raw = await page.getByLabel("복사용 HTML 원문", { exact: true }).inputValue();
  const matches = await page.evaluate(
    ({ raw, rendered }) => {
      const template = document.createElement("template");
      template.innerHTML = raw;
      return rendered === template.innerHTML;
    },
    { raw, rendered },
  );
  expect(matches).toBe(true);
});
