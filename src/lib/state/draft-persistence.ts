import type { JSONContent } from "@tiptap/core";
import {
  createDraftSnapshot,
  draftStorageKey,
  parseDraftSnapshot,
  storeDraftSnapshot,
  type DraftPreferences,
  type DraftSnapshot,
} from "#lib/editor/draft-storage.ts";

export type DraftSaveState = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

type DraftData = { document: JSONContent; preferences: DraftPreferences; markdownDraft?: string };
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type DraftPersistenceOptions = {
  debounceMs: number;
  getStorage: () => DraftStorage | undefined;
  getCurrent: () => DraftData;
  canPersist: () => boolean;
  setState: (state: DraftSaveState) => void;
  setSavedAt: (updatedAt: string) => void;
  onSaved: () => void;
};

function fingerprint({ document, preferences, markdownDraft = "" }: DraftData) {
  return JSON.stringify({ document, preferences, markdownDraft });
}

export function createDraftPersistenceController({
  debounceMs,
  getStorage,
  getCurrent,
  canPersist,
  setState,
  setSavedAt,
  onSaved,
}: DraftPersistenceOptions) {
  let state: DraftSaveState = "idle";
  let lastObservedRaw: string | null = null;
  let lastSavedFingerprint = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function publishState(nextState: DraftSaveState) {
    state = nextState;
    if (!disposed) setState(nextState);
  }

  function clearScheduled() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function seedObserved(raw: string | null) {
    lastObservedRaw = raw;
  }

  function acceptRemote(raw: string | null, snapshot: DraftSnapshot) {
    clearScheduled();
    lastObservedRaw = raw;
    lastSavedFingerprint = fingerprint(snapshot);
    if (!disposed) setSavedAt(snapshot.updatedAt);
    publishState("saved");
  }

  function observeExternal(raw: string | null) {
    if (disposed || raw === lastObservedRaw) return;
    const remote = raw ? parseDraftSnapshot(raw) : undefined;
    const currentFingerprint = fingerprint(getCurrent());
    if (remote && fingerprint(remote) === currentFingerprint) {
      acceptRemote(raw, remote);
      return;
    }
    clearScheduled();
    publishState("conflict");
  }

  function persist(data: DraftData, observedFingerprint?: string) {
    if (disposed) return false;
    const storage = getStorage();
    if (!storage) {
      publishState("error");
      return false;
    }

    let currentRaw: string | null;
    try {
      currentRaw = storage.getItem(draftStorageKey);
    } catch {
      publishState("error");
      return false;
    }
    if (currentRaw !== lastObservedRaw) {
      observeExternal(currentRaw);
      return state !== "conflict";
    }

    const snapshot = createDraftSnapshot(data.document, data.preferences, data.markdownDraft);
    publishState("saving");
    const written = storeDraftSnapshot(storage, snapshot);
    if (written === undefined) {
      publishState("error");
      return false;
    }

    lastObservedRaw = written;
    lastSavedFingerprint = observedFingerprint ?? fingerprint(snapshot);
    setSavedAt(snapshot.updatedAt);
    publishState("saved");
    onSaved();
    return true;
  }

  function schedule(readDraft: () => DraftData) {
    clearScheduled();
    if (disposed || state === "conflict") return;
    publishState("dirty");
    timer = setTimeout(() => {
      timer = undefined;
      persistIfChanged(readDraft());
    }, debounceMs);
  }

  function persistIfChanged(data: DraftData) {
    const nextFingerprint = fingerprint(data);
    if (nextFingerprint === lastSavedFingerprint) publishState("saved");
    else persist(data, nextFingerprint);
  }

  function persistCurrent() {
    return persist(getCurrent());
  }

  function flush() {
    clearScheduled();
    if (disposed || !canPersist()) return;
    if (state === "dirty") persistIfChanged(getCurrent());
    else if (state === "error") persistCurrent();
  }

  function retry() {
    if (!disposed && canPersist()) persistCurrent();
  }

  function overwriteBaseline(raw: string | null) {
    if (disposed) return;
    lastObservedRaw = raw;
    publishState("dirty");
  }

  function dispose() {
    disposed = true;
    clearScheduled();
  }

  return {
    seedObserved,
    acceptRemote,
    observeExternal,
    persistCurrent,
    schedule,
    clearScheduled,
    flush,
    retry,
    overwriteBaseline,
    dispose,
  };
}
