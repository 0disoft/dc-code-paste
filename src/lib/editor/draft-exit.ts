import { normalizeDraftSnapshot, type DraftSnapshot } from "./draft-storage.ts";

const prefix = "dc-code-paste:pending-exit:";

export type PendingDraftExit = {
  id: string;
  revision: number;
  recoveryId: string;
  snapshot: DraftSnapshot;
};

type StoredExit = { pending: PendingDraftExit; clear: () => void };

function clearOnMatch(storage: Storage, key: string, raw: string) {
  return () => {
    try {
      if (storage.getItem(key) === raw) storage.removeItem(key);
    } catch {
      // A committed record makes an uncleared journal harmless on the next load.
    }
  };
}

/** A page can end before an IndexedDB transaction completes. Only journal edits on exit. */
export function stageDraftExit(pending: PendingDraftExit, stores: Storage[]) {
  const key = prefix + pending.recoveryId;
  const raw = JSON.stringify(pending);
  for (const storage of stores) {
    try {
      storage.setItem(key, raw);
      return clearOnMatch(storage, key, raw);
    } catch {
      // Try the tab's storage if the persistent storage quota is exhausted.
    }
  }
}

export function pendingDraftExits(id: string, stores: Storage[]): StoredExit[] {
  const records: StoredExit[] = [];
  for (const storage of stores) {
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const raw = storage.getItem(key);
        if (!raw) continue;
        try {
          const record = JSON.parse(raw) as Partial<PendingDraftExit>;
          if (
            record?.id !== id ||
            typeof record.revision !== "number" ||
            !Number.isInteger(record.revision) ||
            typeof record.recoveryId !== "string" ||
            key !== prefix + record.recoveryId
          )
            continue;
          const snapshot = normalizeDraftSnapshot(record.snapshot);
          if (snapshot)
            records.push({
              pending: { id, revision: record.revision, recoveryId: record.recoveryId, snapshot },
              clear: clearOnMatch(storage, key, raw),
            });
        } catch {
          // Leave unreadable recovery data in place.
        }
      }
    } catch {
      // Storage may be disabled per tab.
    }
  }
  return records.sort((a, b) =>
    a.pending.snapshot.updatedAt.localeCompare(b.pending.snapshot.updatedAt),
  );
}
