import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";
import { expect, test, type Page } from "@playwright/test";
import {
  readActiveDraft,
  readDraftHistory,
  readDraftCopy,
  readWorkspaceRecord,
  seedDraftContent,
} from "../fixtures/draft-browser";
import type { DraftSnapshot, DraftPreferences } from "#lib/editor/draft-storage.ts";

const legacyKey = "dc-code-paste:draft:v1";
const legacyHistoryKey = "dc-code-paste:draft-history:v1";
const legacyCopyKey = "dc-code-paste:last-copied-output:v1";
const fallbackTheme: DraftPreferences = {
  language: "cpp",
  theme: "github-light",
  bodyFontFamily: "sans-serif",
  bodyFontSize: "18px",
  selectionFontFamily: "sans-serif",
  selectionFontSize: "18px",
  codeFontSize: "15px",
  showLineNumbers: false,
  documentTheme: "cleanEditorial",
  structure: "dcTable",
};

function snapshot(title: string): DraftSnapshot {
  return {
    version: 2,
    updatedAt: "2025-04-10T09:00:00Z",
    preferences: fallbackTheme,
    document: {
      type: "doc",
      content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: title }] }],
    },
  };
}

async function ready(page: Page) {
  await expect(page.locator(".article-editor")).toBeVisible();
  await expect(page.getByRole("group", { name: "글쓰기 편집기", exact: true })).toHaveAttribute(
    "aria-busy",
    "false",
  );
}

async function openTool(page: Page, label: string) {
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

async function replaceWithMarkdown(page: Page, value: string) {
  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill(value);
  await reviewAndReplaceMarkdown(page);
  await expect(page.locator(".article-editor")).toContainText(value.slice(2));
}

async function waitForDraftSave(page: Page) {
  await expect(page.locator(".topbar-status")).toHaveAttribute("title", /^이 브라우저에 저장됨/);
}

async function seedLegacy(page: Page, abort = false) {
  const legacy = snapshot("기존 글");
  await page.addInitScript(
    ({ legacy, history, copy, abort }) => {
      if (!localStorage.getItem("dc-code-paste:draft:v1")) {
        localStorage.setItem("dc-code-paste:draft:v1", JSON.stringify(legacy));
        localStorage.setItem("dc-code-paste:draft-history:v1", JSON.stringify([history]));
        localStorage.setItem("dc-code-paste:last-copied-output:v1", JSON.stringify(copy));
      }
      if (abort && !sessionStorage.getItem("allow-migration")) {
        const add = IDBObjectStore.prototype.add;
        IDBObjectStore.prototype.add = function (value, key) {
          if (this.name === "meta" && key === "legacyImported") this.transaction.abort();
          return add.call(this, value, key);
        };
      }
    },
    {
      legacy,
      abort,
      history: {
        ...snapshot("이전 기록"),
        id: "legacy-checkpoint",
        createdAt: legacy.updatedAt,
        name: "구버전 복구점",
      },
      copy: {
        version: 1,
        copiedAt: legacy.updatedAt,
        draft: legacy,
        html: "<p>이전 복사 HTML</p>",
        plainText: "이전 복사",
        channel: "source",
      },
    },
  );
  return legacy;
}

test("imports legacy records once and preserves them when the migration aborts", async ({
  page,
}) => {
  const legacy = await seedLegacy(page, true);
  await page.goto("./");
  await ready(page);
  await expect(page.locator(".article-editor")).toContainText("기존 글");
  expect(await readWorkspaceRecord(page, "drafts")).toEqual([]);
  expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key)!, legacyKey))).toEqual(
    legacy,
  );

  await page.evaluate(() => sessionStorage.setItem("allow-migration", "true"));
  await page.reload();
  await ready(page);
  await expect.poll(() => readWorkspaceRecord(page, "meta", "legacyImported")).toBe(true);
  await expect.poll(() => readActiveDraft(page)).toMatchObject({ document: legacy.document });
  expect((await readDraftHistory(page)).map((record) => record.id)).toEqual(["legacy-checkpoint"]);
  expect(await readDraftCopy(page)).toMatchObject({ html: "<p>이전 복사 HTML</p>" });
  await replaceWithMarkdown(page, "# 마이그레이션 이후");
  await expect
    .poll(async () => JSON.stringify(await readActiveDraft(page)))
    .toContain("마이그레이션 이후");
  await page.reload();
  await ready(page);
  await expect(page.locator(".article-editor")).toContainText("마이그레이션 이후");
  expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key)!, legacyKey))).toEqual(
    legacy,
  );
  expect(
    await page.evaluate(
      (keys) => keys.every((key) => Boolean(localStorage.getItem(key))),
      [legacyHistoryKey, legacyCopyKey],
    ),
  ).toBe(true);
});

test("reads draft titles only for an open storage panel and keeps that panel current", async ({
  page,
  context,
}) => {
  const readCountKey = "test:draft-list-read-count";
  await page.addInitScript((key) => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (query, count) {
      if (this.name === "drafts" && this.transaction.mode === "readonly") {
        sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key)) + 1));
      }
      return getAll.call(this, query, count);
    };
  }, readCountKey);
  const listReads = () => page.evaluate((key) => Number(sessionStorage.getItem(key)), readCountKey);
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await replaceWithMarkdown(page, "# 닫힌 저장함에서 편집한 글");
  await expect
    .poll(() => readWorkspaceRecord(page, "drafts", "initial"))
    .toMatchObject({
      title: "닫힌 저장함에서 편집한 글",
    });
  await expect(page.locator(".topbar-status")).toContainText("저장됨");
  expect(await listReads()).toBe(0);

  await openTool(page, "저장함");
  const list = page.getByRole("region", { name: "내 글", exact: true });
  await expect(list.getByText("닫힌 저장함에서 편집한 글", { exact: true })).toBeVisible();
  expect(await listReads()).toBe(1);

  const otherTab = await context.newPage();
  await otherTab.goto("./");
  await ready(otherTab);
  await openTool(otherTab, "저장함");
  await otherTab.getByRole("button", { name: "새 초안", exact: true }).click();
  await expect(list.getByText("제목 없는 글", { exact: true })).toBeVisible();
  expect(await listReads()).toBeGreaterThan(1);
});

test("keeps history, copies and undo scoped to a draft through switching, archiving and reload", async ({
  page,
}) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await openTool(page, "저장함");
  await page.getByRole("button", { name: "새 초안", exact: true }).click();
  await expect(page.locator(".article-editor")).toHaveText("");
  await expect(page.getByRole("button", { name: "실행 취소", exact: true })).toBeDisabled();
  expect(await readDraftHistory(page)).toEqual([]);
  expect(await readDraftCopy(page)).toBeUndefined();
  await replaceWithMarkdown(page, "# 두 번째 글");
  await openTool(page, "저장함");
  await page.getByRole("button", { name: "초안 스냅샷 저장", exact: true }).click();
  await expect
    .poll(async () => JSON.stringify(await readDraftHistory(page)))
    .toContain("두 번째 글");
  const list = page.getByRole("region", { name: "내 글", exact: true });
  await list
    .getByRole("button", { name: /^기존 글/ })
    .first()
    .click();
  await expect(page.locator(".article-editor")).toContainText("기존 글");
  await expect(page.getByRole("button", { name: "실행 취소", exact: true })).toBeDisabled();
  expect((await readDraftHistory(page))[0]?.id).toBe("legacy-checkpoint");
  expect(await readDraftCopy(page)).toMatchObject({ html: "<p>이전 복사 HTML</p>" });
  await openTool(page, "저장함");
  await list.getByRole("button", { name: "기존 글 보관", exact: true }).click();
  await expect(page.locator(".article-editor")).toContainText("두 번째 글");
  await openTool(page, "저장함");
  await list.getByText("보관한 글 1개", { exact: true }).click();
  await list.getByRole("button", { name: "기존 글 보관 해제", exact: true }).click();
  await expect(list.getByRole("button", { name: "기존 글 보관", exact: true })).toBeVisible();
  await page.reload();
  await ready(page);
  await expect(page.locator(".article-editor")).toContainText("두 번째 글");
  await openTool(page, "저장함");
  await list
    .getByRole("button", { name: /^기존 글/ })
    .first()
    .click();
  await expect(page.locator(".article-editor")).toContainText("기존 글");
});

test("rolls back archiving the active draft when its replacement cannot open", async ({ page }) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await openTool(page, "저장함");
  await page.getByRole("button", { name: "새 초안", exact: true }).click();
  await expect(page.locator(".article-editor")).toHaveText("");
  await replaceWithMarkdown(page, "# 대체 초안");
  await expect.poll(async () => JSON.stringify(await readActiveDraft(page))).toContain("대체 초안");
  await waitForDraftSave(page);
  const replacementId = await page.evaluate(
    () => sessionStorage.getItem("dc-code-paste:active-draft") ?? "initial",
  );
  expect(replacementId).not.toBe("initial");
  const unavailable = { type: "doc", content: [{ type: "unknownNode" }] };
  await seedDraftContent(page, { ...snapshot("대체 초안"), document: unavailable });

  const list = page.getByRole("region", { name: "내 글", exact: true });
  await openTool(page, "저장함");
  await list
    .getByRole("button", { name: /^기존 글/ })
    .first()
    .click();
  await expect(page.locator(".article-editor")).toContainText("기존 글");
  expect(await readWorkspaceRecord(page, "content", replacementId)).toMatchObject({
    document: unavailable,
  });
  await waitForDraftSave(page);
  const activeBefore = await readWorkspaceRecord(page, "drafts", "initial");
  expect(activeBefore).toMatchObject({ archived: false });
  await openTool(page, "저장함");
  await list.getByRole("button", { name: "기존 글 보관", exact: true }).click();
  await expect(
    page.getByText("저장함을 변경하지 못했습니다. 열려 있는 글은 그대로 유지됩니다."),
  ).toBeVisible();

  await expect(page.locator(".article-editor")).toContainText("기존 글");
  expect(await readWorkspaceRecord(page, "drafts", "initial")).toEqual(activeBefore);
  expect(await readWorkspaceRecord(page, "meta", "lastOpened")).toBe("initial");
});

test("keeps the current draft open if the save transaction hits quota", async ({ page }) => {
  await seedLegacy(page);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "content") throw new DOMException("Test quota", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });
  await page.goto("./");
  await ready(page);
  await replaceWithMarkdown(page, "# 저장 못한 글");
  await openTool(page, "저장함");
  await page.getByRole("button", { name: "새 초안", exact: true }).click();
  await expect(
    page.getByText("현재 글을 저장하지 못했습니다. 글을 저장한 뒤 다시 시도해 주세요.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".article-editor")).toContainText("저장 못한 글");
  await expect.poll(async () => JSON.stringify(await readActiveDraft(page))).toContain("기존 글");
  expect(await readWorkspaceRecord(page, "drafts")).toHaveLength(1);
});

test("shows save failure at the new article entry without replacing the editor", async ({
  page,
}) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "content") throw new DOMException("Test quota", "QuotaExceededError");
      return put.call(this, value, key);
    };
  });

  await replaceWithMarkdown(page, "# 작성 중인 글");
  await page.getByRole("button", { name: "새 글", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "현재 글을 저장하지 못했습니다." }),
  ).toBeVisible();
  await expect(page.locator(".article-editor")).toContainText("작성 중인 글");
  expect(await readWorkspaceRecord(page, "drafts")).toHaveLength(1);
});

test("uses a revision check to keep both tabs' drafts when they save at once", async ({
  page,
  context,
}) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await page.getByRole("button", { name: "Markdown 가져오기", exact: true }).click();
  const other = await context.newPage();
  await other.goto("./");
  await ready(other);
  await other.getByRole("button", { name: "Markdown 가져오기", exact: true }).click();
  await Promise.all([
    page.getByLabel("Markdown 원문").fill("동시 저장 A"),
    other.getByLabel("Markdown 원문").fill("동시 저장 B"),
  ]);
  await Promise.all(
    [page, other].map((tab) =>
      tab.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide"))),
    ),
  );
  await expect
    .poll(async () => (await readActiveDraft(page))?.markdownDraft)
    .toMatch(/^동시 저장 [AB]$/);
  const winner = (await readActiveDraft(page))?.markdownDraft;
  const loser = winner === "동시 저장 A" ? "동시 저장 B" : "동시 저장 A";
  await expect
    .poll(async () => (await readDraftHistory(page)).map((record) => record.markdownDraft))
    .toContain(loser);
  expect((await readActiveDraft(page))?.markdownDraft).toBe(winner);

  const losingTab = winner === "동시 저장 A" ? other : page;
  await losingTab.bringToFront();
  await losingTab.getByRole("button", { name: "저장 충돌 비교", exact: true }).click();
  await losingTab.getByRole("button", { name: "내 글을 새 초안으로 저장", exact: true }).click();
  await expect.poll(async () => (await readActiveDraft(losingTab))?.markdownDraft).toBe(loser);
  expect(await readWorkspaceRecord(losingTab, "content", "initial")).toMatchObject({
    markdownDraft: winner,
  });
});

test("recovers edits when the active tab reloads before the autosave timer", async ({ page }) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill("# 새로고침 직전 원고");
  await page.reload();
  await ready(page);
  await openTool(page, "Markdown");
  await expect(page.getByLabel("Markdown 원문")).toHaveValue("# 새로고침 직전 원고");
});

test("keeps the exit journal when reading the recovered draft aborts its transaction", async ({
  page,
}) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await replaceWithMarkdown(page, "# 복구 전 저장본");
  await expect
    .poll(async () => JSON.stringify(await readActiveDraft(page)))
    .toContain("복구 전 저장본");
  await waitForDraftSave(page);
  const { revision } = (await readWorkspaceRecord(page, "drafts", "initial")) as {
    revision: number;
  };
  const recoveryId = "replay-after-read-abort";
  const journalKey = `dc-code-paste:pending-exit:${recoveryId}`;
  const markdownDraft = "# 종료 복구 원고";
  await page.evaluate(
    ({ journalKey, revision, recoveryId, pending }) => {
      localStorage.setItem(
        journalKey,
        JSON.stringify({ id: "initial", revision, recoveryId, snapshot: pending }),
      );
    },
    { journalKey, revision, recoveryId, pending: { ...snapshot("종료 복구 본문"), markdownDraft } },
  );
  await page.addInitScript((marker) => {
    if (sessionStorage.getItem("allow-exit-replay")) return;
    const put = IDBObjectStore.prototype.put;
    const get = IDBObjectStore.prototype.get;
    let replayStarted = false;
    let readFailed = false;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "content" && value?.markdownDraft === marker) {
        if (readFailed) throw new DOMException("Recovery still unavailable", "UnknownError");
        replayStarted = true;
      }
      return put.call(this, value, key);
    };
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === "copies" && replayStarted && !readFailed) {
        readFailed = true;
        request.addEventListener("success", () => this.transaction.abort());
      }
      return request;
    };
  }, markdownDraft);
  await page.reload();
  await ready(page);
  await expect(page.locator(".article-editor")).toContainText("종료 복구 본문");
  expect((await readActiveDraft(page))?.markdownDraft).not.toBe(markdownDraft);
  expect(await page.evaluate((key) => localStorage.getItem(key), journalKey)).not.toBeNull();

  await page.evaluate(() => sessionStorage.setItem("allow-exit-replay", "yes"));
  await page.reload();
  await ready(page);
  expect((await readActiveDraft(page))?.markdownDraft).toBe(markdownDraft);
  expect(await page.evaluate((key) => localStorage.getItem(key), journalKey)).toBeNull();
});

test("does not save a recovered draft twice when exit journal cleanup fails", async ({ page }) => {
  await seedLegacy(page);
  await page.goto("./");
  await ready(page);
  await replaceWithMarkdown(page, "# 복구 전 저장본");
  await expect
    .poll(async () => JSON.stringify(await readActiveDraft(page)))
    .toContain("복구 전 저장본");
  await waitForDraftSave(page);
  const persisted = await readActiveDraft(page);
  const { revision } = (await readWorkspaceRecord(page, "drafts", "initial")) as {
    revision: number;
  };
  const historyBefore = await readDraftHistory(page);
  const recoveryId = "replay-after-cleanup-failure";
  const journalKey = `dc-code-paste:pending-exit:${recoveryId}`;
  const markdownDraft = "# 저장한 종료 초안";
  await page.addInitScript((key) => {
    const removeItem = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (candidate) {
      if (candidate === key && !sessionStorage.getItem("allow-exit-cleanup")) {
        throw new DOMException("Journal cleanup unavailable", "SecurityError");
      }
      return removeItem.call(this, candidate);
    };
  }, journalKey);
  await page.evaluate(
    ({ journalKey, revision, recoveryId, pending }) => {
      localStorage.setItem(
        journalKey,
        JSON.stringify({ id: "initial", revision, recoveryId, snapshot: pending }),
      );
    },
    { journalKey, revision, recoveryId, pending: { ...persisted, markdownDraft } },
  );

  await page.reload();
  await ready(page);
  expect((await readActiveDraft(page))?.markdownDraft).toBe(markdownDraft);
  expect(await readWorkspaceRecord(page, "drafts", "initial")).toMatchObject({
    revision: revision + 1,
  });
  expect(await page.evaluate((key) => localStorage.getItem(key), journalKey)).not.toBeNull();

  const editedDraft = "# 복구 후 새로 저장한 원고";
  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill(editedDraft);
  await expect
    .poll(() => readWorkspaceRecord(page, "drafts", "initial"))
    .toMatchObject({ revision: revision + 2 });
  expect((await readActiveDraft(page))?.markdownDraft).toBe(editedDraft);
  await waitForDraftSave(page);

  await page.evaluate(() => sessionStorage.setItem("allow-exit-cleanup", "yes"));
  await page.reload();
  await ready(page);
  expect((await readActiveDraft(page))?.markdownDraft).toBe(editedDraft);
  expect(await readWorkspaceRecord(page, "drafts", "initial")).toMatchObject({
    revision: revision + 2,
  });
  expect(await readDraftHistory(page)).toEqual(historyBefore);
  expect(await page.evaluate((key) => localStorage.getItem(key), journalKey)).toBeNull();
});
