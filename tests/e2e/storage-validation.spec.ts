import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";
import { expect, test, type Page } from "@playwright/test";
import { readActiveDraft, readWorkspaceRecord } from "../fixtures/draft-browser";
import { readFile } from "node:fs/promises";

const draftKey = "dc-code-paste:draft:v1";
const invalidRaw = "{broken draft kept for download\n";
type RecoveryWindow = typeof window & { blockDismissal?: boolean };

async function openInvalidDraft(page: Page) {
  await page.addInitScript(
    ({ draftKey, invalidRaw }) => {
      if (!localStorage.getItem(draftKey)) localStorage.setItem(draftKey, invalidRaw);
      const remove = IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete = function (key) {
        if (
          this.name === "meta" &&
          key === "invalidLegacy" &&
          (window as RecoveryWindow).blockDismissal
        )
          throw new DOMException("Recovery write blocked", "QuotaExceededError");
        return remove.call(this, key);
      };
    },
    { draftKey, invalidRaw },
  );
  await page.goto("./");
  await expect(page.locator(".article-editor")).toBeVisible();
  await expect(page.getByRole("group", { name: "글쓰기 편집기", exact: true })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(invalidRaw);
  await expect.poll(() => readWorkspaceRecord(page, "meta", "invalidLegacy")).toBe(invalidRaw);
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "원본 내려받기", exact: true }).click();
  expect(await readFile((await (await downloaded).path())!, "utf8")).toBe(invalidRaw);
}

test("starts saving without a false tab conflict after downloading an invalid legacy draft", async ({
  page,
}) => {
  await openInvalidDraft(page);
  const original = await page.locator(".article-editor").textContent();
  await page.getByRole("button", { name: "새 초안 저장 시작", exact: true }).click();
  await expect(page.locator(".topbar-status")).toContainText("저장됨");
  await expect(page.getByRole("button", { name: "새 초안 저장 시작", exact: true })).toHaveCount(0);
  expect((await readActiveDraft(page))?.document.type).toBe("doc");
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(invalidRaw);
  await page.reload();
  await expect(page.locator(".article-editor")).toHaveText(original!);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("keeps the recovery warning when dismissing it fails and permits a later retry", async ({
  page,
}) => {
  await openInvalidDraft(page);
  await page.evaluate(() => {
    (window as RecoveryWindow).blockDismissal = true;
  });
  const dismiss = page.getByRole("button", { name: "새 초안 저장 시작", exact: true });
  await dismiss.click();
  expect(await readWorkspaceRecord(page, "meta", "invalidLegacy")).toBe(invalidRaw);
  await expect(dismiss).toBeVisible();
  await page.evaluate(() => {
    (window as RecoveryWindow).blockDismissal = false;
  });
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), draftKey)).toBe(invalidRaw);
});

test("dismisses only the legacy warning and preserves a newer draft saved by another tab", async ({
  page,
  context,
}) => {
  await openInvalidDraft(page);
  const other = await context.newPage();
  await other.goto("./");
  await expect(other.locator(".article-editor")).toBeVisible();
  await other.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await other.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  await other.getByLabel("Markdown 원문").fill("# 다른 탭의 최신 초안");
  await reviewAndReplaceMarkdown(other);
  await expect
    .poll(async () => JSON.stringify(await readActiveDraft(other)))
    .toContain("다른 탭의 최신 초안");
  await page.getByRole("button", { name: "새 초안 저장 시작", exact: true }).click();
  await expect(page.locator(".topbar-status")).toContainText("저장 충돌");
  expect(JSON.stringify(await readActiveDraft(page))).toContain("다른 탭의 최신 초안");
  await page.getByRole("button", { name: "저장 충돌 비교", exact: true }).click();
  await page.getByRole("button", { name: "다른 탭 초안 불러오기", exact: true }).click();
  await expect(page.locator(".article-editor")).toContainText("다른 탭의 최신 초안");
  await expect(page.locator(".topbar-status")).toContainText("저장됨");
});
