import type { JSONContent } from "@tiptap/core";
import type { DraftRepository } from "#lib/editor/draft-repository.ts";
import {
  createDraftHistorySnapshot,
  type DraftHistorySnapshot,
  type DraftPreferences,
} from "#lib/editor/draft-storage.ts";
import { draftFingerprint, type DraftData } from "./draft-persistence.ts";

type DraftHistoryState = "idle" | "saved" | "error" | "full";
type DraftHistoryOptions = {
  autoIntervalMs: number;
  getRepository: () =>
    | Pick<DraftRepository, "history" | "appendHistory" | "updateHistory">
    | undefined;
  getDraftId: () => string | undefined;
  getCurrent: () => DraftData;
  setHistory: (history: DraftHistorySnapshot[]) => void;
  setState: (state: DraftHistoryState) => void;
  onChanged: (id: string) => void;
};

export function draftHistoryFingerprint(
  document: JSONContent,
  preferences: DraftPreferences,
  markdownDraft = "",
) {
  return draftFingerprint({ document, preferences, markdownDraft });
}

export function createDraftHistoryController(options: DraftHistoryOptions) {
  let lastFingerprint = "";
  let lastSavedAt = 0;
  let savedStateTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let automaticInFlight = false;

  function setState(value: DraftHistoryState) {
    clearTimeout(savedStateTimer);
    savedStateTimer = undefined;
    if (!disposed) options.setState(value);
  }

  function markBaseline(value: DraftData = options.getCurrent()) {
    lastFingerprint = draftFingerprint(value);
    lastSavedAt = Date.now();
  }

  function initialize(history: DraftHistorySnapshot[]) {
    options.setHistory(history);
    lastFingerprint = history[0] ? draftFingerprint(history[0]) : "";
    lastSavedAt = Date.now();
    setState("idle");
  }

  async function refresh(id = options.getDraftId()) {
    const repository = options.getRepository();
    if (!id || !repository || disposed) return;
    try {
      const history = await repository.history(id);
      if (!disposed && id === options.getDraftId()) options.setHistory(history);
      return history;
    } catch {
      if (id === options.getDraftId()) setState("error");
    }
  }

  function setSavedState() {
    setState("saved");
    savedStateTimer = setTimeout(() => setState("idle"), 1300);
  }

  async function save(
    { automatic, force = false }: { automatic: boolean; force?: boolean },
    value = options.getCurrent(),
  ) {
    const id = options.getDraftId();
    const repository = options.getRepository();
    if (!id || !repository || disposed) {
      setState("error");
      return false;
    }
    const fingerprint = draftFingerprint(value);
    if (automatic && !force && fingerprint === lastFingerprint) return false;
    const snapshot = createDraftHistorySnapshot(
      value.document,
      value.preferences,
      value.markdownDraft,
      automatic ? "automatic" : "manual",
      value.aiCandidate,
    );
    try {
      const response = await repository.appendHistory(id, snapshot);
      if (response.status === "saved" && !disposed) options.onChanged(id);
      if (disposed || id !== options.getDraftId()) return false;
      options.setHistory(response.history);
      if (response.status !== "saved") {
        setState(response.status === "full" ? "full" : "error");
        return false;
      }
      lastFingerprint = fingerprint;
      lastSavedAt = Date.now();
      if (!automatic) setSavedState();
      return true;
    } catch {
      if (id === options.getDraftId()) setState("error");
      return false;
    }
  }

  async function checkpointBeforeReplacement() {
    const id = options.getDraftId();
    const value = options.getCurrent();
    const fingerprint = draftFingerprint(value);
    const history = await refresh(id);
    if (!history || disposed || id !== options.getDraftId()) return false;
    if (history.some((item) => draftFingerprint(item) === fingerprint)) return true;
    return save({ automatic: true, force: true }, value);
  }

  function maybeSaveAutomatic() {
    if (automaticInFlight || Date.now() - lastSavedAt < options.autoIntervalMs) return;
    automaticInFlight = true;
    void save({ automatic: true }).finally(() => {
      automaticInFlight = false;
    });
  }

  async function mutateHistory(key: string, name: string | null) {
    const id = options.getDraftId();
    const repository = options.getRepository();
    if (!id || !repository || disposed) return false;
    try {
      const response = await repository.updateHistory(id, key, name);
      if (response.status === "saved" && !disposed) options.onChanged(id);
      if (disposed || id !== options.getDraftId()) return false;
      options.setHistory(response.history);
      setState(
        response.status === "saved" ? "idle" : response.status === "full" ? "full" : "error",
      );
      return response.status === "saved";
    } catch {
      if (id === options.getDraftId()) setState("error");
      return false;
    }
  }

  function dispose() {
    disposed = true;
    clearTimeout(savedStateTimer);
  }

  return {
    currentFingerprint: () => draftFingerprint(options.getCurrent()),
    checkpointBeforeReplacement,
    refresh,
    initialize,
    setSavedState,
    save,
    maybeSaveAutomatic,
    rename: (key: string, name: string) => mutateHistory(key, name),
    remove: (key: string) => mutateHistory(key, null),
    markBaseline,
    dispose,
  };
}
