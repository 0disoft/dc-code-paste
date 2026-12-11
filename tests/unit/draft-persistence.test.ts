import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftRecord, DraftRepository } from "#lib/editor/draft-repository.ts";
import { createDraftSnapshot, type DraftPreferences } from "#lib/editor/draft-storage.ts";
import {
  createDraftPersistenceController,
  draftFingerprint,
} from "#lib/state/draft-persistence.ts";

const preferences: DraftPreferences = {
  language: "cpp",
  theme: "github-light",
  bodyFontFamily: "sans-serif",
  bodyFontSize: "18px",
  selectionFontFamily: "sans-serif",
  selectionFontSize: "18px",
  codeFontSize: "16px",
  showLineNumbers: false,
  documentTheme: "cleanEditorial",
  structure: "dcTable",
};
const document = { type: "doc", content: [{ type: "paragraph" }] };

function harness() {
  let stored: DraftRecord = {
    entry: { id: "one", revision: 0, title: "First", updatedAt: "", archived: false },
    snapshot: createDraftSnapshot(document, preferences, "first"),
  };
  let current = stored.snapshot;
  const recovery = new Map<string, string>();
  const save = vi.fn<DraftRepository["save"]>(
    async (_id, expected, snapshot, key, preserveRemote) => {
      if (expected !== stored.entry.revision) {
        recovery.set(key, snapshot.markdownDraft!);
        return { saved: false, entry: stored.entry };
      }
      if (preserveRemote) recovery.set("remote", stored.snapshot.markdownDraft!);
      stored = { entry: { ...stored.entry, revision: expected + 1 }, snapshot };
      return { saved: true, entry: stored.entry };
    },
  );
  const setState = vi.fn<(state: string) => void>();
  const onSaved = vi.fn<() => void>();
  const getCurrent = () => current;
  const controller = createDraftPersistenceController({
    debounceMs: 50,
    getRepository: () => ({ save, read: async () => stored }),
    getCurrent,
    canPersist: () => true,
    setState,
    setSavedAt: () => {},
    onChanged: () => {},
    onSaved,
  });
  controller.accept(stored);
  return {
    controller,
    recovery,
    save,
    setState,
    onSaved,
    getCurrent,
    review: () => ({
      id: stored.entry.id,
      revision: stored.entry.revision,
      localFingerprint: draftFingerprint(current),
    }),
    stored: () => stored,
    edit: (text: string) => {
      current = createDraftSnapshot(document, preferences, text);
    },
    setRemote: (text: string) => {
      stored = {
        entry: { ...stored.entry, revision: stored.entry.revision + 1 },
        snapshot: createDraftSnapshot(document, preferences, text),
      };
    },
  };
}

describe("transactional draft persistence", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("coalesces edits, materializing only the latest snapshot after the debounce", async () => {
    const { controller, save, stored, edit, getCurrent } = harness();
    const old = vi.fn<typeof getCurrent>(getCurrent);
    const next = vi.fn<typeof getCurrent>(getCurrent);
    edit("old");
    controller.schedule(old);
    await vi.advanceTimersByTimeAsync(20);
    edit("latest");
    controller.schedule(next);
    expect(next).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);
    expect(old).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
    expect(stored().snapshot.markdownDraft).toBe("latest");
  });

  it("flushes the latest unsubmitted text and skips a revision that returned to the saved value", async () => {
    const { controller, edit, getCurrent, save, stored } = harness();
    edit("temp");
    controller.schedule(getCurrent);
    edit("first");
    expect(await controller.flush()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    edit("  latest\n\tworking text\n");
    controller.schedule(getCurrent);
    expect(await controller.flush()).toBe(true);
    expect(stored().snapshot.markdownDraft).toBe("  latest\n\tworking text\n");
  });

  it("keeps both sides on a stale save and preserves the remote draft on explicit overwrite", async () => {
    const { controller, edit, getCurrent, setRemote, stored, recovery, setState, review } =
      harness();
    edit("local");
    controller.schedule(getCurrent);
    setRemote("remote");
    expect(await controller.flush()).toBe(false);
    expect(stored().snapshot.markdownDraft).toBe("remote");
    expect([...recovery.values()]).toContain("local");
    expect(setState).toHaveBeenLastCalledWith("conflict");
    edit("local after conflict");
    controller.schedule(getCurrent);
    expect(await controller.flush()).toBe(false);
    expect([...recovery.values()]).toEqual(["local after conflict"]);
    expect(await controller.overwrite(review())).toBe(true);
    expect(stored().snapshot.markdownDraft).toBe("local after conflict");
    expect(recovery.get("remote")).toBe("remote");
  });

  it("accepts an identical incoming revision without a second save", async () => {
    const { controller, edit, getCurrent, setRemote, save, setState } = harness();
    edit("same");
    controller.schedule(getCurrent);
    setRemote("same");
    await controller.observeExternal("one");
    await vi.advanceTimersByTimeAsync(50);
    expect(save).not.toHaveBeenCalled();
    expect(controller.revision).toBe(1);
    expect(setState).toHaveBeenLastCalledWith("saved");
  });

  it("keeps the first recovery record when the same tab resolves and hits another conflict", async () => {
    const { controller, edit, getCurrent, setRemote, recovery, review } = harness();
    edit("first conflict");
    controller.schedule(getCurrent);
    setRemote("first remote");
    expect(await controller.flush()).toBe(false);
    expect(await controller.overwrite(review())).toBe(true);

    edit("second conflict");
    controller.schedule(getCurrent);
    setRemote("second remote");
    expect(await controller.flush()).toBe(false);
    expect([...recovery.values()]).toEqual(["first conflict", "first remote", "second conflict"]);
  });

  it("writes only the compared revision and rejects edits made after opening the comparison", async () => {
    const { controller, edit, getCurrent, setRemote, stored, save, review } = harness();
    edit("local");
    controller.schedule(getCurrent);
    setRemote("reviewed");
    expect(await controller.flush()).toBe(false);
    const first = review();
    setRemote("newest");
    expect(await controller.overwrite(first)).toBe(false);
    expect(save.mock.calls.at(-1)?.[1]).toBe(first.revision);
    expect(stored().snapshot.markdownDraft).toBe("newest");
    const latest = review();
    const writes = save.mock.calls.length;
    edit("edited after review");
    expect(await controller.overwrite(latest)).toBe(false);
    expect(save.mock.calls).toHaveLength(writes);
  });

  it("shows quota errors without advancing the saved revision and retries the latest draft", async () => {
    const { controller, edit, getCurrent, save, onSaved, setState, stored } = harness();
    save.mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    edit("unsaved");
    controller.schedule(getCurrent);
    expect(await controller.flush()).toBe(false);
    expect(stored().snapshot.markdownDraft).toBe("first");
    expect(controller.revision).toBe(0);
    expect(onSaved).not.toHaveBeenCalled();
    expect(setState).toHaveBeenLastCalledWith("error");
    expect(await controller.flush()).toBe(true);
    expect(stored().snapshot.markdownDraft).toBe("unsaved");
  });
});
