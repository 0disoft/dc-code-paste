import type { Editor } from "@tiptap/core";
import { expect, test } from "@playwright/test";
import { openReadyEditor } from "../fixtures/editor-browser";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";

type ClipboardWindow = typeof window & {
  selectedHtml?: string;
  selectedText?: string;
  selectedPng?: { width: number; height: number };
};

test("copies a pinned code block and exports a reversed selection of adjacent blocks", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async write([item]: ClipboardItem[]) {
          if (item!.types.includes("image/png")) {
            const blob = await item!.getType("image/png");
            const bytes = new DataView(await blob.arrayBuffer());
            (window as ClipboardWindow).selectedPng = {
              width: bytes.getUint32(16),
              height: bytes.getUint32(20),
            };
          } else {
            (window as ClipboardWindow).selectedHtml = await (
              await item!.getType("text/html")
            ).text();
          }
        },
        writeText(text: string) {
          (window as ClipboardWindow).selectedText = text;
          return Promise.resolve();
        },
      },
    });
  });
  const editor = await openReadyEditor(page);
  await page.getByRole("button", { name: "Markdown 가져오기", exact: true }).click();
  const code = "  let x = 1;\n\n\treturn x;";
  await page
    .getByLabel("Markdown 원문")
    .fill(
      [
        "건너뛸 머리말",
        "",
        "```fy filename=sample.fy {1}",
        code,
        "```",
        "",
        "선택할 다음 문단",
        "",
        "건너뛸 꼬리말",
      ].join("\n"),
    );
  await reviewAndReplaceMarkdown(page);
  await editor.locator("pre").click();
  await page.getByText("세부 설정", { exact: true }).click();
  await page.getByRole("checkbox", { name: "줄번호", exact: true }).check();
  const trigger = page.getByRole("button", { name: "선택 블록 내보내기", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "선택 블록 내보내기", exact: true });
  const preview = dialog.getByRole("region", { name: "선택 블록 미리보기" });
  await expect(preview).toContainText("sample.fy");
  await expect(preview.locator("[data-dc-code-line-number]")).toHaveCount(3);
  await expect(preview).not.toContainText("선택할 다음 문단");

  // Editor transactions can still arrive while the dialog is open.
  await editor.evaluate((element) => {
    const { editor: tiptap } = element as HTMLElement & { editor: Editor };
    const first = tiptap.state.doc.firstChild!;
    tiptap.commands.setTextSelection(first.nodeSize + 1);
    tiptap.commands.insertContent("새 편집 ");
  });
  await dialog.getByRole("button", { name: "HTML 복사", exact: true }).click();
  const html = await page.evaluate(() => (window as ClipboardWindow).selectedHtml ?? "");
  expect(html).toContain("sample.fy");
  expect(html).toContain("return");
  expect(html).toMatch(/border-left:\s*4px solid/);
  expect(html).not.toMatch(/새 편집|건너뛸|선택할 다음 문단/);
  await dialog.getByRole("button", { name: "텍스트 복사", exact: true }).click();
  expect(await page.evaluate(() => (window as ClipboardWindow).selectedText)).toBe(code);
  await dialog.getByRole("button", { name: "PNG 복사", exact: true }).click();
  await expect(dialog.getByText("선택한 블록을 복사했습니다.")).toBeVisible();
  const png = await page.evaluate(() => (window as ClipboardWindow).selectedPng);
  expect(png?.width).toBe(1560);
  expect(png?.height).toBeGreaterThan(80);

  await dialog.getByRole("button", { name: "닫기", exact: true }).click();
  await editor.evaluate((element) => {
    const { editor: tiptap } = element as HTMLElement & { editor: Editor };
    const { doc } = tiptap.state;
    const codeStart = doc.child(0).nodeSize;
    const paragraphStart = codeStart + doc.child(1).nodeSize;
    tiptap.commands.setTextSelection({ from: paragraphStart + 3, to: codeStart + 3 });
  });
  await trigger.click();
  await expect(dialog.getByText(/^2개 블록/)).toBeVisible();
  await expect(preview).toContainText("새 편집");
  await expect(preview).toContainText("선택할 다음 문단");
  await expect(preview).not.toContainText("건너뛸 꼬리말");
});
