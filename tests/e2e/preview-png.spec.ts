import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openReadyEditor } from "../fixtures/editor-browser";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";

type PngClipboardWindow = typeof window & {
  copiedPng?: { type: string; width: number; height: number; colors: number };
};

test("copies the full preview as a PNG at the selected preview width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async write([item]: ClipboardItem[]) {
          const png = await item!.getType("image/png");
          const url = URL.createObjectURL(png);
          try {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
            const colors = new Set<number>();
            for (let index = 0; index < data.length; index += 64) {
              if (data[index + 3])
                colors.add(data[index]! * 65_536 + data[index + 1]! * 256 + data[index + 2]!);
            }
            (window as PngClipboardWindow).copiedPng = {
              type: png.type,
              width: canvas.width,
              height: canvas.height,
              colors: colors.size,
            };
          } finally {
            URL.revokeObjectURL(url);
          }
        },
      },
    });
  });
  await openReadyEditor(page);
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  const lines = Array.from({ length: 32 }, (_, index) => `    let u8 value${index} = ${index};`);
  await page
    .getByLabel("Markdown 원문")
    .fill(["# PNG 미리보기", "", "```fairyc", ...lines, "```", "", "마지막 문단"].join("\n"));
  await reviewAndReplaceMarkdown(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await page.getByRole("button", { name: "모바일", exact: true }).click();
  const surface = page.locator(".preview-surface");
  await expect(surface).toContainText("마지막 문단");
  const visibleHeight = await page
    .locator(".canvas-view:not([hidden]) .canvas-scroll")
    .evaluate((element) => element.clientHeight);

  await page.getByRole("button", { name: "PNG 복사", exact: true }).click();
  await expect(page.getByText("PNG 이미지를 복사했습니다.")).toBeVisible();
  const image = await page.evaluate(() => (window as PngClipboardWindow).copiedPng!);
  expect(image).toMatchObject({ type: "image/png", width: 780 });
  expect(image.height).toBeGreaterThan(visibleHeight * 2);
  expect(image.colors).toBeGreaterThan(8);
});

test(
  "offers the generated PNG as a download when clipboard access is denied",
  {
    tag: "@pages-smoke",
  },
  async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          write() {
            return Promise.reject(new DOMException("Clipboard blocked", "NotAllowedError"));
          },
        },
      });
    });
    await openReadyEditor(page);
    await page.getByRole("button", { name: "미리보기", exact: true }).click();
    await page.getByRole("button", { name: "PNG 복사", exact: true }).click();
    const downloadButton = page.getByRole("button", { name: "PNG 다운로드", exact: true });
    await expect(downloadButton).toBeVisible();
    const downloaded = page.waitForEvent("download");
    await downloadButton.click();
    const png = await downloaded;
    expect(png.suggestedFilename()).toBe("dc-code-paste.png");
    expect((await readFile(await png.path())).subarray(0, 8).toString("hex")).toBe(
      "89504e470d0a1a0a",
    );
  },
);
