import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  createDraftHistorySnapshot,
  createDraftSnapshot,
  type DraftPreferences,
} from "#lib/editor/draft-storage.ts";
import { createPresetSnapshot, presetStorageKey } from "#lib/editor/preset-storage.ts";
import { createWorkspaceBackup, type BackupContents } from "#lib/editor/workspace-backup.ts";
import { readWorkspaceRecord, readActiveDraft } from "../fixtures/draft-browser";

type BackupTestWindow = typeof window & {
  completedBackupWrites: { draftIds: string[]; history: number };
};

const preferences: DraftPreferences = {
  language: "cpp",
  theme: "github-light",
  bodyFontFamily: "sans-serif",
  bodyFontSize: "18px",
  selectionFontFamily: "sans-serif",
  selectionFontSize: "18px",
  codeFontSize: "16px",
  showLineNumbers: true,
  documentTheme: "cleanEditorial",
  structure: "dcTable",
};
const doc = (title: string) => ({
  type: "doc",
  content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: title }] }],
});

function fixture(): BackupContents {
  return {
    drafts: [
      {
        id: "alpha",
        archived: false,
        snapshot: createDraftSnapshot(doc("이동할 첫 글"), preferences, "# 첫 글 미적용 Markdown"),
        history: [
          {
            ...createDraftHistorySnapshot(doc("이전 판본 A"), preferences, "이전 미적용 Markdown"),
            name: "가져갈 기록",
          },
          { ...createDraftHistorySnapshot(doc("이전 판본 B"), preferences), name: "남겨둘 기록" },
        ],
      },
      {
        id: "beta",
        archived: true,
        snapshot: createDraftSnapshot(doc("이동할 보관 글"), preferences),
        history: [],
      },
    ],
    presets: [
      createPresetSnapshot("가져갈 프리셋", doc("프리셋 본문"), preferences),
      createPresetSnapshot("남겨둘 프리셋", doc("다른 프리셋"), preferences),
    ],
  };
}

async function openStorage(page: Page) {
  await expect(page.locator(".article-editor")).toContainText("DC-CODE-PASTE");
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "저장함", exact: true }).click();
  return page.getByRole("region", { name: "작업 공간 백업", exact: true });
}

async function openBackup(page: Page, content: Buffer) {
  const section = page.getByRole("region", { name: "작업 공간 백업", exact: true });
  await section.getByLabel("작업 공간 백업 JSON 파일").setInputFiles({
    name: "workspace-backup.json",
    mimeType: "application/json",
    buffer: content,
  });
  return section.getByRole("group", { name: "복원할 항목", exact: true });
}

test("moves selected drafts, individual history and presets into a second browser context", async ({
  page,
  browser,
  baseURL,
}) => {
  const source = fixture();
  await page.addInitScript(
    ({ key, presets }) => localStorage.setItem(key, JSON.stringify({ version: 1, presets })),
    { key: presetStorageKey, presets: source.presets },
  );
  await page.goto("./");
  await expect.poll(() => readActiveDraft(page)).toBeDefined();
  await page.evaluate(
    (drafts) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("dc-code-paste:workspace");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(["drafts", "content", "history"], "readwrite");
          for (const draft of drafts) {
            const title = draft.snapshot.document.content?.[0]?.content?.[0]?.text;
            tx.objectStore("drafts").add({
              id: draft.id,
              title,
              archived: draft.archived,
              updatedAt: draft.snapshot.updatedAt,
              revision: 0,
            });
            tx.objectStore("content").add(draft.snapshot, draft.id);
            for (const snapshot of draft.history)
              tx.objectStore("history").add({ draftId: draft.id, id: snapshot.id, snapshot });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    source.drafts,
  );
  const section = await openStorage(page);
  await section.getByRole("button", { name: "백업 항목 선택" }).click();
  const selection = section.getByRole("group", { name: "백업할 항목" });
  await selection.getByRole("checkbox", { name: "이동할 첫 글", exact: true }).check();
  await selection.getByRole("button", { name: "기록 고르기" }).click();
  await selection.getByRole("checkbox", { name: /가져갈 기록/ }).check();
  await selection.getByRole("checkbox", { name: /이동할 보관 글/ }).check();
  await selection.getByRole("checkbox", { name: "가져갈 프리셋", exact: true }).check();
  const downloaded = page.waitForEvent("download");
  await section.getByRole("button", { name: "선택 항목 백업 파일 저장" }).click();
  const download = await downloaded;
  const bytes = await readFile(await download.path());
  const backup = JSON.parse(bytes.toString()) as BackupContents;
  expect(backup.drafts).toHaveLength(2);
  expect(backup.drafts.find(({ id }) => id === "alpha")?.history.map(({ name }) => name)).toEqual([
    "가져갈 기록",
  ]);
  expect(backup.presets.map(({ name }) => name)).toEqual(["가져갈 프리셋"]);

  const destination = await browser.newContext({ baseURL });
  try {
    const target = await destination.newPage();
    await target.goto("./");
    const restore = await openStorage(target);
    const review = await openBackup(target, bytes);
    await review.getByRole("checkbox", { name: /이동할 보관 글/ }).uncheck();
    await restore.getByRole("button", { name: "선택 항목 복원", exact: true }).click();
    await expect(restore.getByRole("status")).toContainText("새 초안 1개, 프리셋 1개");
    const initial = (await readWorkspaceRecord(target, "drafts")) as {
      id: string;
      title: string;
    }[];
    const moved = initial.find(({ title }) => title === "이동할 첫 글")!;
    expect(moved.id).not.toBe("alpha");
    expect(await readWorkspaceRecord(target, "content", moved.id)).toMatchObject({
      markdownDraft: "# 첫 글 미적용 Markdown",
      preferences: { showLineNumbers: true },
    });
    const history = (await readWorkspaceRecord(target, "history", moved.id)) as { name: string }[];
    expect(history.map(({ name }) => name)).toEqual(["가져갈 기록"]);
    await expect(target.locator(".article-editor")).toContainText("DC-CODE-PASTE");
    await expect(target.getByRole("region", { name: "프리셋", exact: true })).toContainText(
      "가져갈 프리셋",
    );

    const again = await openBackup(target, bytes);
    await expect(again.getByRole("checkbox", { name: /이동할 첫 글 · 같은 초안/ })).toBeVisible();
    await expect(
      again.getByRole("checkbox", { name: /가져갈 프리셋 · 같은 프리셋/ }),
    ).toBeDisabled();
    await restore.getByRole("button", { name: "선택 항목 복원", exact: true }).click();
    await expect(restore.getByRole("status")).toContainText("중복 1개");
    const final = (await readWorkspaceRecord(target, "drafts")) as {
      title: string;
      archived: boolean;
    }[];
    expect(final.filter(({ title }) => title === "이동할 첫 글")).toHaveLength(1);
    expect(final.find(({ title }) => title === "이동할 보관 글")?.archived).toBe(false);
  } finally {
    await destination.close();
  }
});

test("rolls back the draft batch and reports a separately retryable preset write failure", async ({
  page,
  context,
}) => {
  const source = fixture();
  const bytes = Buffer.from(createWorkspaceBackup(source).content);
  await page.goto("./");
  const restore = await openStorage(page);
  await page.evaluate((presetKey) => {
    const originalAdd = IDBObjectStore.prototype.add;
    const originalSet = Storage.prototype.setItem;
    const writes: BackupTestWindow["completedBackupWrites"] = { draftIds: [], history: 0 };
    (window as BackupTestWindow).completedBackupWrites = writes;
    IDBObjectStore.prototype.add = function (value, key) {
      const request = originalAdd.call(this, value, key);
      if (this.name === "content") {
        request.addEventListener("success", () => {
          writes.draftIds.push(String(request.result));
          if (writes.draftIds.length === 2) this.transaction.abort();
        });
      } else if (this.name === "history" && this.transaction.objectStoreNames.contains("content")) {
        request.addEventListener("success", () => {
          writes.history += 1;
        });
      }
      return request;
    };
    window.addEventListener(
      "fail-backup-presets",
      () => {
        IDBObjectStore.prototype.add = originalAdd;
        Storage.prototype.setItem = function (key, value) {
          if (key === presetKey) throw new DOMException("quota", "QuotaExceededError");
          return originalSet.call(this, key, value);
        };
      },
      { once: true },
    );
    window.addEventListener(
      "allow-backup-presets",
      () => {
        Storage.prototype.setItem = originalSet;
      },
      { once: true },
    );
  }, presetStorageKey);
  await expect((await openBackup(page, bytes)).getByText("이동할 첫 글")).toBeVisible();
  const button = restore.getByRole("button", { name: "선택 항목 복원", exact: true });
  const draftsBefore = await readWorkspaceRecord(page, "drafts");
  expect(draftsBefore).toHaveLength(1);
  await button.click();
  await expect(restore.getByRole("alert")).toBeVisible();
  const writes = await page.evaluate(() => (window as BackupTestWindow).completedBackupWrites);
  expect(writes.draftIds).toHaveLength(2);
  expect(writes.history).toBe(source.drafts[0].history.length);
  expect(await readWorkspaceRecord(page, "drafts")).toEqual(draftsBefore);
  for (const id of writes.draftIds) {
    expect(await readWorkspaceRecord(page, "content", id)).toBeUndefined();
    expect(await readWorkspaceRecord(page, "history", id)).toEqual([]);
  }
  expect(await page.evaluate((key) => localStorage.getItem(key), presetStorageKey)).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("fail-backup-presets")));
  await button.click();
  await expect(restore.getByRole("alert")).toContainText("프리셋을 저장하지 못했습니다");
  await expect(restore.getByRole("status")).toContainText("새 초안 2개, 프리셋 0개");
  const drafts = (await readWorkspaceRecord(page, "drafts")) as { id: string; title: string }[];
  expect(drafts).toHaveLength(3);
  const moved = drafts.find(({ title }) => title === "이동할 첫 글")!;
  const other = await context.newPage();
  const changed = "# 다른 탭에서 이어 쓴 원고";
  try {
    await other.addInitScript(
      (id) => sessionStorage.setItem("dc-code-paste:active-draft", id),
      moved.id,
    );
    await other.goto("./");
    await expect(other.locator(".article-editor")).toContainText("이동할 첫 글");
    await other.getByRole("button", { name: "Markdown 가져오기", exact: true }).click();
    await other.getByLabel("Markdown 원문").fill(changed);
    await expect.poll(() => readActiveDraft(other)).toMatchObject({ markdownDraft: changed });
  } finally {
    await other.close();
  }
  await page.evaluate(() => window.dispatchEvent(new Event("allow-backup-presets")));
  await button.click();
  await expect(restore.getByRole("status")).toContainText("새 초안 0개, 프리셋 2개");
  expect(await readWorkspaceRecord(page, "drafts")).toHaveLength(3);
  expect(await readWorkspaceRecord(page, "content", moved.id)).toMatchObject({
    markdownDraft: changed,
  });
});
