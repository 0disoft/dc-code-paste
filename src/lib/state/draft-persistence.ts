import {
  createDraftSnapshot,
  createSnapshotId,
  type DraftSnapshot,
} from "#lib/editor/draft-storage.ts";
import type { DraftRecord, DraftRepository } from "#lib/editor/draft-repository.ts";
import type { PendingDraftExit } from "#lib/editor/draft-exit.ts";

export type DraftSaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
export type DraftData = Pick<
  DraftSnapshot,
  "document" | "preferences" | "markdownDraft" | "aiCandidate"
>;
export type DraftConflictToken = { id: string; revision: number; localFingerprint: string };
export type DraftConflictReview = {
  token: DraftConflictToken;
  local: DraftData;
  other?: DraftSnapshot;
  archived: boolean;
};
export type DraftConflictAction = "load" | "overwrite" | "split";

type DraftPersistenceOptions = {
  debounceMs: number;
  getRepository: () => Pick<DraftRepository, "read" | "save"> | undefined;
  getCurrent: () => DraftData;
  canPersist: () => boolean;
  setState: (state: DraftSaveState) => void;
  setSavedAt: (updatedAt: string) => void;
  onChanged: (draftId: string, saved: boolean) => void;
  onSaved: () => void;
};

export function draftFingerprint({
  document,
  preferences,
  markdownDraft = "",
  aiCandidate = "",
}: DraftData) {
  return JSON.stringify({
    document,
    preferences,
    markdownDraft,
    ...(aiCandidate ? { aiCandidate } : {}),
  });
}

export function createDraftPersistenceController(options: DraftPersistenceOptions) {
  let current: DraftRecord | undefined;
  let savedFingerprint = "";
  let state: DraftSaveState = "idle";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve(true);
  let generation = 0;
  let session = 0;
  let recoveryId: string | undefined;
  let disposed = false;

  function publish(next: DraftSaveState) {
    state = next;
    if (!disposed) options.setState(next);
  }

  function clearScheduled() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function accept(record: DraftRecord) {
    clearScheduled();
    session += 1;
    recoveryId = undefined;
    current = record;
    savedFingerprint = draftFingerprint(record.snapshot);
    options.setSavedAt(record.entry.updatedAt);
    publish("saved");
  }

  function enqueue(read: () => DraftData, overwrite?: DraftConflictToken, remote?: DraftRecord) {
    const forSession = session;
    const forGeneration = generation;
    const run = pending.then(async () => {
      const repository = options.getRepository();
      if (disposed || forSession !== session || !options.canPersist()) return false;
      if (!repository || !current) {
        publish("error");
        return false;
      }
      const draftId = current.entry.id;
      const data = read();
      const fingerprint = draftFingerprint(data);
      if (
        overwrite &&
        (state !== "conflict" ||
          draftId !== overwrite.id ||
          fingerprint !== overwrite.localFingerprint)
      )
        return false;
      const remoteChanged = remote && remote.entry.revision > current.entry.revision;
      if (!overwrite && remote && !remoteChanged) return state !== "conflict";
      if (
        remoteChanged &&
        !remote.entry.archived &&
        draftFingerprint(remote.snapshot) === fingerprint
      ) {
        current = remote;
        recoveryId = undefined;
        savedFingerprint = fingerprint;
        options.setSavedAt(remote.entry.updatedAt);
        publish(forGeneration === generation ? "saved" : "dirty");
        return true;
      }
      if (
        !overwrite &&
        !remoteChanged &&
        state !== "conflict" &&
        fingerprint === savedFingerprint
      ) {
        if (forGeneration === generation) publish("saved");
        return true;
      }
      const snapshot = createDraftSnapshot(
        data.document,
        data.preferences,
        data.markdownDraft,
        data.aiCandidate,
      );
      const isConflict = state === "conflict" || remoteChanged;
      if (!isConflict) publish("saving");

      try {
        recoveryId ??= `conflict-${createSnapshotId()}`;
        const result = await repository.save(
          draftId,
          overwrite?.revision ?? current.entry.revision,
          snapshot,
          recoveryId,
          Boolean(overwrite),
        );
        if (!disposed) options.onChanged(draftId, result.saved);
        if (forSession !== session || disposed) return false;
        if (!result.saved) {
          publish("conflict");
          return false;
        }
        current = { entry: result.entry, snapshot };
        recoveryId = undefined;
        savedFingerprint = fingerprint;
        options.setSavedAt(result.entry.updatedAt);
        publish(forGeneration === generation ? "saved" : "dirty");
        options.onSaved();
        return true;
      } catch {
        if (forSession === session) publish(isConflict ? "conflict" : "error");
        return false;
      }
    });
    pending = run;
    return run;
  }

  function schedule(read: () => DraftData) {
    clearScheduled();
    if (disposed) return;
    generation += 1;
    if (state !== "conflict") publish("dirty");
    timer = setTimeout(() => {
      timer = undefined;
      void enqueue(read);
    }, options.debounceMs);
  }

  function flush() {
    clearScheduled();
    if (disposed || !options.canPersist()) return Promise.resolve(false);
    if (state === "saved") return pending;
    return enqueue(options.getCurrent);
  }

  async function observeExternal(draftId: string) {
    if (disposed || current?.entry.id !== draftId) return;
    try {
      const remote = await options.getRepository()?.read(draftId);
      if (
        !remote ||
        current?.entry.id !== draftId ||
        remote.entry.revision <= current.entry.revision
      )
        return;
      await enqueue(options.getCurrent, undefined, remote);
    } catch {
      // A subsequent save will check the stored revision again inside the transaction.
    }
  }

  function overwrite(review: DraftConflictToken) {
    if (disposed || current?.entry.id !== review.id || state !== "conflict")
      return Promise.resolve(false);
    // The repository checks this exact reviewed revision in the write transaction.
    return enqueue(options.getCurrent, review);
  }

  function dispose() {
    disposed = true;
    clearScheduled();
  }

  function captureExit(): PendingDraftExit | undefined {
    if (!current || state === "saved" || disposed || !options.canPersist()) return;
    const data = options.getCurrent();
    if (state !== "conflict" && draftFingerprint(data) === savedFingerprint) return;
    recoveryId ??= `conflict-${createSnapshotId()}`;
    return {
      id: current.entry.id,
      revision: current.entry.revision,
      recoveryId,
      snapshot: createDraftSnapshot(
        data.document,
        data.preferences,
        data.markdownDraft,
        data.aiCandidate,
      ),
    };
  }

  return {
    accept,
    schedule,
    clearScheduled,
    flush,
    observeExternal,
    overwrite,
    captureExit,
    dispose,
    get revision() {
      return current?.entry.revision;
    },
  };
}
