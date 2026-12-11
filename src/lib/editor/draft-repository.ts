import type { JSONContent } from "@tiptap/core";
import {
  createDraftHistorySnapshot,
  createSnapshotId,
  draftHistoryStorageKey,
  draftStorageKey,
  isManualDraftSnapshot,
  maxDraftHistoryCount,
  maxSavedDraftCount,
  normalizeDraftHistorySnapshot,
  normalizeDraftSnapshot,
  parseDraftHistorySnapshots,
  parseDraftSnapshot,
  type DraftHistorySnapshot,
  type DraftSnapshot,
} from "./draft-storage.ts";
import { copiedOutputStorageKey, parseCopiedOutput, type CopiedOutput } from "./copied-output.ts";
import type { BackupDraft, BackupSelection } from "./workspace-backup.ts";

export const draftDatabaseName = "dc-code-paste:workspace";
export const draftWorkspaceSignalKey = "dc-code-paste:workspace-change";
export const draftTabKey = "dc-code-paste:active-draft";
export const initialDraftId = "initial";
const stores = ["drafts", "content", "history", "copies", "meta"];

export type DraftListItem = {
  id: string;
  title: string;
  updatedAt: string;
  revision: number;
  archived: boolean;
};
type HistoryRow = {
  draftId: string;
  id: string;
  snapshot: DraftHistorySnapshot;
  recovery?: boolean;
};
export type DraftRecord = { entry: DraftListItem; snapshot: DraftSnapshot };
export type DraftView = DraftRecord & {
  history: DraftHistorySnapshot[];
  copiedOutput?: CopiedOutput;
  invalidLegacy?: string;
};
type SaveResult = { saved: true; entry: DraftListItem } | { saved: false; entry: DraftListItem };
type HistoryResult = { status: "saved" | "full" | "missing"; history: DraftHistorySnapshot[] };

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function draftTitle(document: JSONContent) {
  function find(node: JSONContent, type: string): string {
    if (node.type === type)
      return (
        node.content
          ?.map((child) => child.text ?? "")
          .join("")
          .trim() ?? ""
      );
    for (const child of node.content ?? []) {
      const title = find(child, type);
      if (title) return title;
    }
    return "";
  }
  const title = find(document, "heading") || find(document, "paragraph");
  return (title.length > 64 ? `${title.slice(0, 64)}…` : title) || "제목 없는 글";
}

function entryFor(id: string, snapshot: DraftSnapshot, revision = 0): DraftListItem {
  return {
    id,
    title: draftTitle(snapshot.document),
    updatedAt: snapshot.updatedAt,
    revision,
    archived: false,
  };
}

function addDraft(tx: IDBTransaction, snapshot: DraftSnapshot, id = createSnapshotId()) {
  const entry = entryFor(id, snapshot);
  tx.objectStore("drafts").add(entry);
  tx.objectStore("content").add(snapshot, id);
  return { entry, snapshot };
}

function historyRows(tx: IDBTransaction, id: string): Promise<HistoryRow[]> {
  return result(tx.objectStore("history").index("draftId").getAll(id));
}

function sortedHistory(rows: HistoryRow[]) {
  return rows
    .map((row) => (row.recovery ? { ...row.snapshot, recovery: true as const } : row.snapshot))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function recoveryRow(id: string, snapshot: DraftSnapshot, name: string, key?: string): HistoryRow {
  const entry = createDraftHistorySnapshot(
    snapshot.document,
    snapshot.preferences,
    snapshot.markdownDraft,
    "manual",
    snapshot.aiCandidate,
  );
  const recoveryId = key ?? entry.id;
  return {
    draftId: id,
    id: recoveryId,
    snapshot: { ...entry, id: recoveryId, name },
    recovery: true,
  };
}

function saveTabId(id: string) {
  try {
    sessionStorage.setItem(draftTabKey, id);
  } catch {
    // The durable last-opened draft still works if session storage is blocked.
  }
}

function readTabId() {
  try {
    return sessionStorage.getItem(draftTabKey);
  } catch {
    return null;
  }
}

function openDatabase(factory: IDBFactory) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(draftDatabaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("drafts", { keyPath: "id" });
      db.createObjectStore("content");
      db.createObjectStore("history", { keyPath: ["draftId", "id"] }).createIndex(
        "draftId",
        "draftId",
      );
      db.createObjectStore("copies");
      db.createObjectStore("meta");
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("The draft database is blocked by another tab."));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) db.close();
      else {
        db.onversionchange = () => db.close();
        resolve(db);
      }
    };
  });
}

export function createDraftRepository(factory: IDBFactory, legacyStorage?: Storage) {
  const database = openDatabase(factory);

  async function transact<T>(
    names: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ) {
    const db = await database;
    const tx = db.transaction(names, mode);
    const completed = new Promise<DOMException | undefined>((resolve) => {
      tx.oncomplete = () => resolve(undefined);
      tx.onabort = () =>
        resolve(tx.error ?? new DOMException("Draft transaction aborted", "AbortError"));
    });
    try {
      const value = await work(tx);
      const error = await completed;
      if (error) throw error;
      return value;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* The transaction already finished. */
      }
      await completed;
      throw error;
    }
  }

  function readwrite<T>(names: string[], work: (tx: IDBTransaction) => Promise<T>) {
    return transact(names, "readwrite", work);
  }

  async function readDraft(tx: IDBTransaction, id: string) {
    const [entry, snapshot] = await Promise.all([
      result<DraftListItem | undefined>(tx.objectStore("drafts").get(id)),
      result<DraftSnapshot | undefined>(tx.objectStore("content").get(id)),
    ]);
    return entry && snapshot ? { entry, snapshot } : undefined;
  }

  async function readView(tx: IDBTransaction, id: string): Promise<DraftView | undefined> {
    const [draft, history, copiedOutput, invalidLegacy] = await Promise.all([
      readDraft(tx, id),
      historyRows(tx, id),
      result<CopiedOutput | undefined>(tx.objectStore("copies").get(id)),
      id === initialDraftId
        ? result<string | undefined>(tx.objectStore("meta").get("invalidLegacy"))
        : undefined,
    ]);
    if (draft) return { ...draft, history: sortedHistory(history), copiedOutput, invalidLegacy };
  }

  async function initialize(fallback: DraftSnapshot, validate: (value: DraftSnapshot) => boolean) {
    const lastTab = readTabId();
    const view = await readwrite(stores, async (tx) => {
      const meta = tx.objectStore("meta");
      const [migration, lastOpened] = await Promise.all([
        result(meta.get("legacyImported")),
        result(meta.get("lastOpened")),
      ]);
      if (!migration) {
        if (!legacyStorage) throw new Error("Legacy draft storage is unavailable.");
        const raw = legacyStorage.getItem(draftStorageKey);
        const legacy = raw ? parseDraftSnapshot(raw) : undefined;
        const validLegacy = legacy && validate(legacy) ? legacy : undefined;
        addDraft(tx, validLegacy ?? fallback, initialDraftId);
        if (raw && !validLegacy) meta.put(raw, "invalidLegacy");
        const legacyHistory = legacyStorage.getItem(draftHistoryStorageKey);
        if (legacyHistory) {
          for (const snapshot of parseDraftHistorySnapshots(legacyHistory).filter(validate)) {
            const row: HistoryRow = { draftId: initialDraftId, id: snapshot.id, snapshot };
            tx.objectStore("history").put(row);
          }
        }
        const copied = parseCopiedOutput(legacyStorage.getItem(copiedOutputStorageKey));
        if (copied && validate(copied.draft)) tx.objectStore("copies").put(copied, initialDraftId);
        meta.add(true, "legacyImported");
        meta.put(initialDraftId, "lastOpened");
        return (await readView(tx, initialDraftId))!;
      }
      const entries: DraftListItem[] = await result(tx.objectStore("drafts").getAll());
      const live = entries
        .filter((entry) => !entry.archived)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const chosen =
        live.find((entry) => entry.id === lastTab) ??
        live.find((entry) => entry.id === lastOpened) ??
        live[0];
      const id = chosen?.id ?? addDraft(tx, fallback).entry.id;
      return (await readView(tx, id))!;
    });
    saveTabId(view.entry.id);
    return view;
  }

  function list(): Promise<DraftListItem[]> {
    return transact(["drafts"], "readonly", async (tx) => {
      const entries: DraftListItem[] = await result(tx.objectStore("drafts").getAll());
      return entries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    });
  }

  function get(id: string) {
    return transact(stores, "readonly", (tx) => readView(tx, id));
  }

  function read(id: string) {
    return transact(["drafts", "content"], "readonly", (tx) => readDraft(tx, id));
  }

  async function select(id: string) {
    const view = await readwrite(stores, async (tx) => {
      const item = await readView(tx, id);
      if (!item || item.entry.archived) return;
      tx.objectStore("meta").put(id, "lastOpened");
      return item;
    });
    if (view) saveTabId(id);
    return view;
  }

  async function create(snapshot: DraftSnapshot, source?: Pick<DraftListItem, "id" | "revision">) {
    const view = await readwrite(["drafts", "content", "meta"], async (tx): Promise<DraftView> => {
      if (source) {
        const latest: DraftListItem | undefined = await result(
          tx.objectStore("drafts").get(source.id),
        );
        if (latest?.revision !== source.revision) throw new Error("Draft revision changed.");
      }
      const draft = addDraft(tx, snapshot);
      tx.objectStore("meta").put(draft.entry.id, "lastOpened");
      return { ...draft, history: [] };
    });
    saveTabId(view.entry.id);
    return view;
  }

  function readBackupDrafts(selections: BackupSelection["drafts"]): Promise<BackupDraft[]> {
    return transact(["drafts", "content", "history"], "readonly", async (tx) => {
      const drafts: BackupDraft[] = [];
      for (const { id, historyIds } of selections) {
        const current = await readDraft(tx, id);
        const rows = historyIds.length ? sortedHistory(await historyRows(tx, id)) : [];
        const wanted = new Set(historyIds);
        const history = rows.filter((row) => wanted.has(row.id));
        if (!current || history.length !== wanted.size)
          throw new Error("선택한 초안이나 기록이 바뀌었습니다. 목록을 다시 확인해 주세요.");
        drafts.push({ id, archived: current.entry.archived, snapshot: current.snapshot, history });
      }
      return drafts;
    });
  }

  async function restoreBackupInTransaction(
    tx: IDBTransaction,
    drafts: readonly BackupDraft[],
    add: boolean,
  ) {
    const entries: DraftListItem[] = await result(tx.objectStore("drafts").getAll());
    const byTime = new Map<string, DraftListItem[]>();
    for (const entry of entries) {
      const matching = byTime.get(entry.updatedAt) ?? [];
      matching.push(entry);
      byTime.set(entry.updatedAt, matching);
    }
    const duplicates: string[] = [];
    const added: DraftListItem[] = [];
    for (const draft of drafts) {
      const matching = byTime.get(draft.snapshot.updatedAt) ?? [];
      const signature = JSON.stringify(draft.snapshot);
      let duplicate = false;
      for (const { id } of matching) {
        const stored: unknown = await result(tx.objectStore("content").get(id));
        if (JSON.stringify(normalizeDraftSnapshot(stored)) !== signature) continue;
        const history = draft.history.length
          ? new Map(
              sortedHistory(await historyRows(tx, id)).map(
                (row) => [row.id, JSON.stringify(normalizeDraftHistorySnapshot(row))] as const,
              ),
            )
          : new Map();
        if (draft.history.every((row) => history.get(row.id) === JSON.stringify(row))) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) {
        duplicates.push(draft.id);
      } else if (add) {
        const { entry } = addDraft(tx, draft.snapshot);
        for (const snapshot of draft.history) {
          tx.objectStore("history").add({
            draftId: entry.id,
            id: snapshot.id,
            snapshot,
            ...(snapshot.recovery ? { recovery: true } : {}),
          } satisfies HistoryRow);
        }
        matching.push(entry);
        byTime.set(entry.updatedAt, matching);
        added.push(entry);
      }
    }
    return { duplicates, added };
  }

  function inspectBackup(drafts: readonly BackupDraft[]) {
    return transact(["drafts", "content", "history"], "readonly", (tx) =>
      restoreBackupInTransaction(tx, drafts, false),
    );
  }

  function restoreBackup(drafts: readonly BackupDraft[]) {
    return readwrite(["drafts", "content", "history"], (tx) =>
      restoreBackupInTransaction(tx, drafts, true),
    );
  }

  async function archive(
    id: string,
    archived: boolean,
    currentId: string,
    expected: number | undefined,
    fallback: DraftSnapshot,
    validateReplacement: (document: JSONContent) => boolean,
  ) {
    const view = await readwrite(stores, async (tx) => {
      const item: DraftListItem | undefined = await result(tx.objectStore("drafts").get(id));
      if (!item || (expected !== undefined && item.revision !== expected))
        throw new Error("Draft changed before archiving.");
      tx.objectStore("drafts").put({ ...item, archived, revision: item.revision + 1 });
      if (!archived || currentId !== id) return;
      const entries: DraftListItem[] = await result(tx.objectStore("drafts").getAll());
      const next = entries
        .filter((entry) => !entry.archived)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      const selected = next?.id ?? addDraft(tx, fallback).entry.id;
      const replacement = await readView(tx, selected);
      if (!replacement || !validateReplacement(replacement.snapshot.document))
        throw new Error("Replacement draft is unavailable.");
      tx.objectStore("meta").put(selected, "lastOpened");
      return replacement;
    });
    if (view) saveTabId(view.entry.id);
    return view;
  }

  async function saveInTransaction(
    tx: IDBTransaction,
    id: string,
    expected: number,
    snapshot: DraftSnapshot,
    recoveryId: string,
    preserveRemote = false,
  ): Promise<SaveResult> {
    if (!normalizeDraftSnapshot(snapshot)) throw new Error("Unsupported draft document.");
    const entry: DraftListItem | undefined = await result(tx.objectStore("drafts").get(id));
    if (!entry) throw new Error("Draft no longer exists.");
    if (entry.revision !== expected || entry.archived) {
      tx.objectStore("history").put(
        recoveryRow(id, snapshot, "다른 탭과 충돌한 내 글", recoveryId),
      );
      return { saved: false, entry };
    }
    if (preserveRemote) {
      const previous: DraftSnapshot | undefined = await result(tx.objectStore("content").get(id));
      if (previous)
        tx.objectStore("history").add(recoveryRow(id, previous, "덮어쓰기 전 다른 탭의 글"));
    }
    const updated = entryFor(id, snapshot, entry.revision + 1);
    tx.objectStore("drafts").put(updated);
    tx.objectStore("content").put(snapshot, id);
    return { saved: true, entry: updated };
  }

  function save(
    id: string,
    expected: number,
    snapshot: DraftSnapshot,
    recoveryId: string,
    preserveRemote = false,
  ): Promise<SaveResult> {
    return readwrite(["drafts", "content", "history"], (tx) =>
      saveInTransaction(tx, id, expected, snapshot, recoveryId, preserveRemote),
    );
  }

  function recover(id: string, expected: number, snapshot: DraftSnapshot, recoveryId: string) {
    return readwrite(stores, async (tx) => {
      const meta = tx.objectStore("meta");
      const key = ["exit-replay", id, recoveryId, expected, snapshot.updatedAt];
      const processed = await result<boolean | undefined>(meta.get(key));
      let saved: boolean | undefined;
      if (!processed) {
        ({ saved } = await saveInTransaction(tx, id, expected, snapshot, recoveryId));
        meta.put(true, key);
      }
      const view = await readView(tx, id);
      if (!view) throw new Error("Recovered draft could not be read.");
      return { saved, view };
    });
  }

  function history(id: string) {
    return transact(["history"], "readonly", async (tx) =>
      sortedHistory(await historyRows(tx, id)),
    );
  }

  function appendHistory(id: string, snapshot: DraftHistorySnapshot): Promise<HistoryResult> {
    if (!normalizeDraftSnapshot(snapshot))
      return Promise.reject(new Error("Unsupported draft document."));
    return readwrite(["history"], async (tx) => {
      const rows = await historyRows(tx, id);
      if (
        isManualDraftSnapshot(snapshot) &&
        rows.filter((row) => !row.recovery && isManualDraftSnapshot(row.snapshot)).length >=
          maxSavedDraftCount
      )
        return { status: "full", history: sortedHistory(rows) };
      const next: HistoryRow = { draftId: id, id: snapshot.id, snapshot };
      const all = [next, ...rows];
      const automatic = all
        .filter((row) => !row.recovery && !isManualDraftSnapshot(row.snapshot))
        .sort((a, b) => b.snapshot.updatedAt.localeCompare(a.snapshot.updatedAt));
      const removed = new Set(automatic.slice(maxDraftHistoryCount));
      const store = tx.objectStore("history");
      for (const row of removed) store.delete([id, row.id]);
      if (!removed.has(next)) store.put(next);
      return { status: "saved", history: sortedHistory(all.filter((row) => !removed.has(row))) };
    });
  }

  function updateHistory(id: string, key: string, name: string | null): Promise<HistoryResult> {
    return readwrite(["history"], async (tx) => {
      const rows = await historyRows(tx, id);
      const row = rows.find((item) => item.id === key);
      if (!row) return { status: "missing", history: sortedHistory(rows) };
      const store = tx.objectStore("history");
      if (name === null) {
        store.delete([id, key]);
        return { status: "saved", history: sortedHistory(rows.filter((item) => item !== row)) };
      }
      const title = name.trim().slice(0, 60);
      if (
        title &&
        !isManualDraftSnapshot(row.snapshot) &&
        rows.filter((item) => !item.recovery && isManualDraftSnapshot(item.snapshot)).length >=
          maxSavedDraftCount
      ) {
        return { status: "full", history: sortedHistory(rows) };
      }
      const { name: _previous, ...snapshot } = row.snapshot;
      row.snapshot = title ? { ...snapshot, name: title, kind: "manual" } : snapshot;
      store.put(row);
      return { status: "saved", history: sortedHistory(rows) };
    });
  }

  function getCopy(id: string): Promise<CopiedOutput | undefined> {
    return transact(["copies"], "readonly", (tx) => result(tx.objectStore("copies").get(id)));
  }

  function writeCopy(id: string, output?: CopiedOutput) {
    return readwrite(["copies"], async (tx) => {
      if (output) tx.objectStore("copies").put(output, id);
      else tx.objectStore("copies").delete(id);
    });
  }

  function dismissInvalidLegacy() {
    return readwrite(["meta"], async (tx) => {
      tx.objectStore("meta").delete("invalidLegacy");
    });
  }

  return {
    async ready() {
      await database;
    },
    initialize,
    list,
    get,
    read,
    select,
    create,
    readBackupDrafts,
    inspectBackup,
    restoreBackup,
    archive,
    save,
    recover,
    history,
    appendHistory,
    updateHistory,
    getCopy,
    writeCopy,
    dismissInvalidLegacy,
    close: () => {
      void database.then(
        (db) => db.close(),
        () => {},
      );
    },
  };
}

export type DraftRepository = ReturnType<typeof createDraftRepository>;
