import { chromium } from "@playwright/test";

const target = process.argv[2] ?? "http://127.0.0.1:4173/";
const runs = 7;
const browser = await chromium.launch();

try {
  const samples = [];
  for (let run = 0; run < runs; run++) {
    const page = await browser.newPage({ viewport: { width: 1487, height: 900 } });
    await page.goto(target, { waitUntil: "domcontentloaded" });
    await page.locator(".editor-surface:not([inert]) .article-editor").waitFor();
    const startup = await page.evaluate(() => {
      const assets = (
        performance.getEntriesByType("resource") as PerformanceResourceTiming[]
      ).filter((entry) => new URL(entry.name).pathname.endsWith(".js"));
      const stages = Object.fromEntries(
        performance
          .getEntriesByType("measure")
          .filter((entry) => entry.name.startsWith("dc-code-paste:"))
          .map(({ name, duration }) => [name, Math.round(duration)]),
      );
      return {
        editorReadyMs: Math.round(performance.now()),
        scripts: assets.length,
        scriptKiB: Math.round(
          assets.reduce((bytes, asset) => bytes + asset.decodedBodySize, 0) / 1024,
        ),
        stages,
      };
    });
    await page.getByRole("button", { name: "미리보기", exact: true }).click();
    await page.locator(".preview-surface table").first().waitFor();
    const previewMs = await page.evaluate(
      () => performance.getEntriesByName("dc-code-paste:first-preview").at(-1)?.duration,
    );
    samples.push({
      ...startup,
      firstPreviewMs: previewMs === undefined ? undefined : Math.round(previewMs),
    });
    await page.close();
  }
  const median = (values: number[]) =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(
    JSON.stringify(
      {
        runs,
        medianEditorReadyMs: median(samples.map((sample) => sample.editorReadyMs)),
        medianScripts: median(samples.map((sample) => sample.scripts)),
        medianScriptKiB: median(samples.map((sample) => sample.scriptKiB)),
        samples,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
