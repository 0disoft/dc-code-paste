import { expect, test, type Page } from "@playwright/test";
import { readActiveDraft } from "../fixtures/draft-browser";
import { openReadyEditor } from "../fixtures/editor-browser";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";

test.use({ serviceWorkers: "allow" });

async function openPreparedEditor(page: Page) {
  const editor = await openReadyEditor(page);
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      message: "the offline shell controls the working page after its first install",
      timeout: 15_000,
    })
    .toBe(true);
  return editor;
}

async function openHtmlSource(page: Page) {
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "HTML 원문 보기", exact: true }).click();
  return page.getByLabel("복사용 HTML 원문", { exact: true });
}

test(
  "reopens, edits and exports a saved draft offline with an uncached grammar",
  { tag: "@pages-smoke" },
  async ({ page, context, baseURL }) => {
    test.skip(!baseURL?.endsWith("/dc-code-paste/"), "served by the Pages artifact fixture");
    const editor = await openPreparedEditor(page);
    const online = "연결되어 있을 때 저장한 오프라인 초안";
    await editor.locator("p").first().fill(online);
    await expect.poll(async () => JSON.stringify(await readActiveDraft(page))).toContain(online);

    const grammar = await page.evaluate(async () => {
      const manifest = await fetch("./offline-optional.json");
      const optional: string[] = await manifest.json();
      const keys = await caches.keys();
      const appCache = keys.find((name) => name.startsWith("dc-code-paste:"));
      if (!appCache) throw new Error("Offline cache was not created");
      const cache = await caches.open(appCache);
      return {
        optionalCount: optional.length,
        cachedOptional: (
          await Promise.all(optional.map((path) => cache.match(new URL(path, document.baseURI))))
        ).some(Boolean),
      };
    });
    expect(grammar.optionalCount).toBeGreaterThan(10);
    expect(grammar.cachedOptional).toBe(false);

    await context.addCookies([{ name: "dc-test-offline", value: "true", url: page.url() }]);
    await context.setOffline(true);
    await page.reload();
    await expect(editor).toContainText(online);
    await expect(page.getByText(/오프라인 편집 중/)).toBeVisible();

    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
    const offline = "오프라인에서 편집한 문장";
    await page
      .getByLabel("Markdown 원문")
      .fill(
        [
          `# ${online}`,
          "",
          offline,
          "",
          '```fy filename="offline.fy" {2}',
          "module offline_example;",
          "  return <value>;",
          "```",
        ].join("\n"),
      );
    await reviewAndReplaceMarkdown(page);
    await expect(editor).toContainText(offline);
    await editor.locator("pre").click();
    await page.getByText("세부 설정", { exact: true }).click();
    await page.getByLabel("줄번호", { exact: true }).check();

    const html = await openHtmlSource(page);
    await expect(html).toHaveValue(/오프라인에서 편집한 문장/);
    await expect(html).toHaveValue(/offline\.fy/);
    await expect(html).toHaveValue(/data-dc-code-line-number="">2<\/span>/);
    await expect(html).toHaveValue(/border-left:4px solid/);
    await expect(html).toHaveValue(/&nbsp;&nbsp;return&nbsp;&lt;value&gt;;/);
    await expect.poll(async () => JSON.stringify(await readActiveDraft(page))).toContain(offline);
    await page.reload();
    await expect(editor).toContainText(offline);
  },
);

test(
  "rebuilds the offline shell during an online visit after Cache Storage is cleared",
  { tag: "@pages-smoke" },
  async ({ page, context, baseURL }) => {
    test.skip(!baseURL?.endsWith("/dc-code-paste/"), "served by the Pages artifact fixture");
    const editor = await openPreparedEditor(page);
    const draft = "캐시 삭제 후 다시 열 초안";
    await editor.locator("p").first().fill(draft);
    await expect.poll(async () => JSON.stringify(await readActiveDraft(page))).toContain(draft);

    const cacheName = await page.evaluate(async () => {
      const key = (await caches.keys()).find((name) => name.startsWith("dc-code-paste:"));
      if (!key || !(await caches.delete(key))) throw new Error("Offline cache was not removed");
      return key;
    });
    await page.reload();
    await expect(editor).toContainText(draft);
    await expect
      .poll(() =>
        page.evaluate(async (key) => {
          const cache = await caches.open(key);
          return Boolean(await cache.match((await navigator.serviceWorker.ready).scope));
        }, cacheName),
      )
      .toBe(true);

    await context.addCookies([{ name: "dc-test-offline", value: "true", url: page.url() }]);
    await context.setOffline(true);
    await page.reload();
    await expect(editor).toContainText(draft);
    await expect(await openHtmlSource(page)).toHaveValue(/캐시 삭제 후 다시 열 초안/);
  },
);

test(
  "waits for a successful draft save before applying a worker update",
  { tag: "@pages-smoke" },
  async ({ page, baseURL }) => {
    test.skip(!baseURL?.endsWith("/dc-code-paste/"), "served by the Pages artifact fixture");
    const editor = await openPreparedEditor(page);
    const response = await page.request.post("./__test/service-worker-update");
    expect(response.status()).toBe(204);
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
    const update = page.getByRole("button", { name: "저장 후 업데이트" });
    await expect(update).toBeEnabled();

    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = () => {
        throw new Error("Simulated IndexedDB write failure");
      };
      window.addEventListener(
        "restore-test-indexeddb-writes",
        () => {
          IDBObjectStore.prototype.put = put;
        },
        { once: true },
      );
    });
    const edited = "업데이트 전에 저장할 초안";
    await editor.locator("p").first().fill(edited);
    await update.click();
    await expect(
      page.getByRole("alert").filter({ hasText: "초안을 저장한 뒤 다시 시도해 주세요." }),
    ).toBeVisible();
    expect(
      await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting)),
    ).toBe(true);
    await expect(editor).toContainText(edited);

    await page.evaluate(() => window.dispatchEvent(new Event("restore-test-indexeddb-writes")));
    await Promise.all([page.waitForEvent("load"), update.click()]);
    await expect(editor).toContainText(edited);
    await expect(update).not.toBeVisible();
  },
);
