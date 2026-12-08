import type { Page } from "@playwright/test";
import type { DraftHistorySnapshot, DraftSnapshot } from "#lib/editor/draft-storage.ts";
import type { CopiedOutput } from "#lib/editor/copied-output.ts";

export async function readWorkspaceRecord(
  page: Page,
  store: "content" | "history" | "copies" | "drafts" | "meta",
  id?: string,
) {
  return page.evaluate(
    ({ store, id }) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open("dc-code-paste:workspace");
        let missing = false;
        open.onupgradeneeded = () => {
          missing = true;
          open.transaction?.abort();
        };
        open.onerror = () => {
          if (missing) resolve(undefined);
          else reject(open.error);
        };
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(store)) {
            db.close();
            resolve(undefined);
            return;
          }
          const tx = db.transaction(store);
          const objectStore = tx.objectStore(store);
          const key = id ?? sessionStorage.getItem("dc-code-paste:active-draft") ?? "initial";
          const request =
            store === "history"
              ? objectStore.index("draftId").getAll(key)
              : store === "drafts" && !id
                ? objectStore.getAll()
                : objectStore.get(key);
          tx.oncomplete = () => {
            db.close();
            if (store !== "history") {
              resolve(request.result);
              return;
            }
            const records = request.result as { snapshot: { updatedAt: string } }[];
            resolve(
              records
                .map((row) => row.snapshot)
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
            );
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { store, id },
  );
}

export async function readActiveDraft(page: Page) {
  return (await readWorkspaceRecord(page, "content")) as DraftSnapshot | undefined;
}

export async function readDraftHistory(page: Page) {
  return ((await readWorkspaceRecord(page, "history")) ?? []) as DraftHistorySnapshot[];
}

export async function readDraftCopy(page: Page) {
  return (await readWorkspaceRecord(page, "copies")) as CopiedOutput | undefined;
}

export async function readWorkspaceRaw(page: Page, store: "content" | "history" | "copies") {
  const value = await readWorkspaceRecord(page, store);
  return value === undefined || (Array.isArray(value) && !value.length)
    ? null
    : JSON.stringify(value);
}

/** Seed data after mount in coverage for pre-existing history and missing-record behavior. */
export async function seedDraftHistory(page: Page, snapshots: DraftHistorySnapshot[]) {
  await page.evaluate(
    (entries) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("dc-code-paste:workspace");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const id = sessionStorage.getItem("dc-code-paste:active-draft") ?? "initial";
          const tx = db.transaction("history", "readwrite");
          const store = tx.objectStore("history");
          const request = store.index("draftId").openKeyCursor(IDBKeyRange.only(id));
          request.onsuccess = () => {
            const cursor = request.result;
            if (cursor) {
              store.delete(cursor.primaryKey);
              cursor.continue();
            } else {
              for (const snapshot of entries) store.put({ draftId: id, id: snapshot.id, snapshot });
            }
          };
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
    snapshots,
  );
}

export async function seedDraftContent(page: Page, snapshot: DraftSnapshot) {
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("dc-code-paste:workspace");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("content", "readwrite");
          tx.objectStore("content").put(
            value,
            sessionStorage.getItem("dc-code-paste:active-draft") ?? "initial",
          );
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
    snapshot,
  );
}
