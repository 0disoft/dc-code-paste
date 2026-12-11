import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";
import { selectEditorParagraphs } from "../fixtures/editor-selection";
import { chromium, type Page } from "@playwright/test";

const defaultSizes = [30, 300, 1_000];
const selectedSize = process.argv[3] ? Number(process.argv[3]) : undefined;
if (selectedSize !== undefined && !defaultSizes.includes(selectedSize)) {
  throw new Error("Use a document size of 30, 300 or 1000 blocks.");
}
const sizes = selectedSize === undefined ? defaultSizes : [selectedSize];
const iterations = 20;
const target = process.argv[2] ?? "http://127.0.0.1:4173/";

function marker(iteration: number) {
  return `BENCHMARK_EDIT_${iteration}_END`;
}

function markdown(blockCount: number) {
  const blocks = [marker(0)];
  for (let index = 1; index < blockCount; index++) {
    if (index % 10 === 0) {
      blocks.push(
        `~~~js\nconst item${index} = [1, 2, 3];\nconsole.log(item${index}.map(value => value * 2));\n~~~`,
      );
    } else if (index % 5 === 0) {
      blocks.push(`## Section ${index}`);
    } else {
      blocks.push(
        `Paragraph ${index} with **bold text**, a [reference](https://example.com/page/${index}), and representative prose for this browser test.`,
      );
    }
  }
  return blocks.join("\n\n");
}

function measurePreview(page: Page, token: string) {
  return page.evaluate((expected) => {
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="미리보기"]');
    if (!button) throw new Error("Preview button is missing");

    return new Promise<number>((resolve, reject) => {
      const start = performance.now();
      const timeout = setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Preview rendering timed out for ${expected}`));
      }, 12_000);
      const observer = new MutationObserver(() => {
        const surface = document.querySelector(".preview-surface");
        if (!surface?.textContent?.includes(expected)) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve(performance.now() - start);
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      button.click();
    });
  }, token);
}

function percentile(sorted: number[], fraction: number) {
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(1));
}

const browser = await chromium.launch();
try {
  for (const blocks of sizes) {
    const page = await browser.newPage({ viewport: { width: 1487, height: 900 } });
    await page.goto(target);
    const editor = page.locator(".article-editor");
    await editor.waitFor();
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
    await page.getByLabel("Markdown 원문").fill(markdown(blocks));
    await reviewAndReplaceMarkdown(page);
    await editor.getByText(marker(0), { exact: true }).waitFor();
    const coldMs = await measurePreview(page, marker(0));

    const samples: number[] = [];
    for (let iteration = 1; iteration <= iterations; iteration++) {
      await page.getByRole("button", { name: "글쓰기", exact: true }).click();
      await selectEditorParagraphs(page, 0);
      await page.waitForFunction(
        (text) => window.getSelection()?.toString() === text,
        marker(iteration - 1),
      );
      await page.keyboard.insertText(marker(iteration));
      await editor.getByText(marker(iteration), { exact: true }).waitFor();
      samples.push(await measurePreview(page, marker(iteration)));
    }
    const sorted = samples.sort((a, b) => a - b);
    console.log({
      blocks,
      iterations,
      coldMs: Number(coldMs.toFixed(1)),
      p50Ms: percentile(sorted, 0.5),
      p95Ms: percentile(sorted, 0.95),
    });
    await page.close();
  }
} finally {
  await browser.close();
}
