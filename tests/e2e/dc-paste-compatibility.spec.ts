import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { parseMarkdownToDocument } from "#lib/editor/markdown-import.ts";
import { pasteRichText } from "../fixtures/clipboard-browser.ts";
import { readActiveDraft, readDraftCopy, seedDraftContent } from "../fixtures/draft-browser.ts";
import { openReadyEditor } from "../fixtures/editor-browser.ts";

const title = "붙여넣기 검증 표본";
const privatePurpose = "PRIVATE_COMPATIBILITY_PURPOSE";
const sourceLink = "https://example.com/dc-paste";
const codeLines = ["function example() {", "  const 값 = 42;", "", "    return 값;", "}"];
const code = codeLines.join("\n");

type ClipboardWindow = Window & {
  richCopy?: { html: string; plain: string };
  sourceCopy?: string;
};

test(
  "keeps the DC output contract across formatted copy, HTML source and draft restore",
  {
    tag: "@pages-smoke",
  },
  async ({ page }) => {
    const markdown = await readFile(
      new URL("../fixtures/dc-paste-compatibility.md", import.meta.url),
      "utf8",
    );
    await page.addInitScript(() => {
      const captured = window as ClipboardWindow;
      // Keep the test independent of host clipboard permissions and implementation.
      class ClipboardPayload {
        constructor(private readonly items: Record<string, Blob | Promise<Blob>>) {}

        async getType(type: string) {
          const item = this.items[type];
          if (!item) throw new Error(`Missing clipboard type: ${type}`);
          return item;
        }
      }
      Object.defineProperty(window, "ClipboardItem", { value: ClipboardPayload });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async write([item]: ClipboardPayload[]) {
            const [html, plain] = await Promise.all([
              item!.getType("text/html").then((blob) => blob.text()),
              item!.getType("text/plain").then((blob) => blob.text()),
            ]);
            captured.richCopy = { html, plain };
          },
          async writeText(value: string) {
            captured.sourceCopy = value;
          },
        },
      });
    });
    const editor = await openReadyEditor(page);
    const initial = await readActiveDraft(page);
    expect(initial).toBeDefined();
    await seedDraftContent(page, {
      ...initial!,
      document: { ...parseMarkdownToDocument(markdown), attrs: { writingPurpose: privatePurpose } },
      preferences: {
        ...initial!.preferences,
        theme: "catppuccin-mocha",
        bodyFontFamily: "system-ui",
        bodyFontSize: "16px",
        codeFontSize: "14px",
        showLineNumbers: true,
      },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("group", { name: "글쓰기 편집기" })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(editor.getByText(title, { exact: true })).toBeVisible();
    expect((await readActiveDraft(page))?.document.attrs?.writingPurpose).toBe(privatePurpose);
    await expect(editor.locator("pre")).toHaveAttribute("data-filename", "sample.js");

    await page.getByRole("button", { name: "디씨 복사", exact: true }).click();
    const richCopy = () => page.evaluate(() => (window as ClipboardWindow).richCopy);
    await expect.poll(richCopy).toBeDefined();
    const { html, plain } = (await richCopy())!;
    expect(html).not.toContain(privatePurpose);
    expect(plain).not.toContain(privatePurpose);
    expect(plain).toContain(code);

    const structure = await page.evaluate((markup) => {
      const root = document.createElement("template");
      root.innerHTML = markup;
      const codeBlock = root.content.querySelector("[data-dc-code]");
      const lineNumbers = Array.from(
        codeBlock?.querySelectorAll("[data-dc-code-line-number]") ?? [],
        (number) => number.textContent,
      );
      const highlighted = Array.from(codeBlock?.children ?? []).flatMap((row, index) =>
        (row as HTMLElement).style.borderLeftWidth ? [index + 1] : [],
      );
      const rows = Array.from(root.content.querySelectorAll("tr"), (row) =>
        Array.from(row.cells, (cell) => cell.textContent?.trim()),
      );
      const heading = Array.from(root.content.querySelectorAll("td")).find(
        (cell) => cell.style.fontSize === "24px" && cell.style.fontWeight === "700",
      );
      return {
        title: heading?.textContent,
        emphasis: root.content.querySelector("strong")?.textContent,
        link: root.content.querySelector("a")?.getAttribute("href"),
        filename: codeBlock?.previousElementSibling?.textContent,
        lineNumbers,
        highlighted,
        rows,
      };
    }, html);
    expect(structure).toMatchObject({
      title,
      emphasis: "강조 문장",
      link: sourceLink,
      filename: "sample.js",
      lineNumbers: ["1", "2", "3", "4", "5"],
      highlighted: [2],
    });
    expect(structure.rows).toEqual(
      expect.arrayContaining([
        ["3.", expect.stringContaining("상위 항목")],
        ["•", "하위 항목"],
        ["4.", "다음 항목"],
        ["항목", "값"],
        ["코드", "유지"],
      ]),
    );
    await expect.poll(async () => (await readDraftCopy(page))?.html).toBe(html);

    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "HTML 원문 보기", exact: true }).click();
    const sourceField = page.getByLabel("복사용 HTML 원문", { exact: true });
    await expect(sourceField).not.toHaveValue("");
    const sourceHtml = await sourceField.inputValue();
    const sameBody = await page.evaluate(
      ({ rich, source }) => {
        const formatted = document.createElement("template");
        const raw = document.createElement("template");
        formatted.innerHTML = rich;
        raw.innerHTML = source;
        const attribution = Array.from(formatted.content.querySelectorAll("a")).find(
          (link) => link.textContent === "Created with dc-code-paste",
        );
        const footer = attribution?.closest("table");
        if (!footer) return false;
        footer.remove();
        return formatted.innerHTML === raw.innerHTML;
      },
      { rich: html, source: sourceHtml },
    );
    expect(sameBody).toBe(true);
    await page.getByRole("button", { name: "원문 복사", exact: true }).click();
    await expect
      .poll(() => page.evaluate(() => (window as ClipboardWindow).sourceCopy))
      .toBe(sourceHtml);
    await expect.poll(async () => (await readDraftCopy(page))?.channel).toBe("source");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(editor.getByText(title, { exact: true })).toBeVisible();
    await expect.poll(async () => (await readDraftCopy(page))?.html).toBe(sourceHtml);

    const returned = JSON.parse(
      await readFile(new URL("../fixtures/dc-paste-captured.json", import.meta.url), "utf8"),
    ) as { rich: string; source: string };
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "마지막 복사 결과", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "마지막 복사 결과", exact: true });
    await dialog.getByRole("tab", { name: "붙여넣은 결과와 비교", exact: true }).click();
    const input = dialog.getByLabel("붙여넣은 결과", { exact: true });
    const result = dialog.getByRole("region", { name: "붙여넣기 비교 결과", exact: true });
    const changes = result.locator("article");
    const previous = changes.getByRole("region", { name: "복사 당시", exact: true });
    for (const mode of ["rich", "source"] as const) {
      await pasteRichText(input, returned[mode], plain);
      await dialog.getByRole("button", { name: "붙여넣기 결과 비교", exact: true }).click();
      await expect(result).toContainText("텍스트 차이가 없습니다.");
      await expect(result).toContainText("링크 그대로");
      await expect(result).toContainText("목록 그대로");
      if (mode === "rich") {
        await expect(result).toContainText("인라인 스타일 바뀜");
      }
      for (const header of ["항목", "값"]) {
        await expect(previous.getByText(header, { exact: true })).toHaveCount(
          mode === "rich" ? 1 : 0,
        );
      }
    }
  },
);
