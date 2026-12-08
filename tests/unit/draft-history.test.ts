import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftRepository } from "#lib/editor/draft-repository.ts";
import type { DraftHistorySnapshot, DraftPreferences } from "#lib/editor/draft-storage.ts";
import { createDraftHistoryController } from "#lib/state/draft-history.ts";
import type { DraftData } from "#lib/state/draft-persistence.ts";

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

function harness() {
  let id = "first";
  let current: DraftData = {
    document: { type: "doc", content: [{ type: "paragraph" }] },
    preferences,
  };
  let visible: DraftHistorySnapshot[] = [];
  const records = new Map<string, DraftHistorySnapshot[]>();
  const append = vi.fn<DraftRepository["appendHistory"]>(async (draftId, snapshot) => {
    const history = [snapshot, ...(records.get(draftId) ?? [])];
    records.set(draftId, history);
    return { status: "saved", history };
  });
  const setState = vi.fn<(state: string) => void>();
  const controller = createDraftHistoryController({
    autoIntervalMs: 30_000,
    getRepository: () => ({
      history: async (draftId) => records.get(draftId) ?? [],
      appendHistory: append,
      updateHistory: async () => ({ status: "missing", history: [] }),
    }),
    getDraftId: () => id,
    getCurrent: () => current,
    setHistory: (history) => {
      visible = history;
    },
    setState,
    onChanged: () => {},
  });
  controller.initialize([]);
  return {
    controller,
    append,
    records,
    setState,
    visible: () => visible,
    edit: (text: string) => {
      current = { ...current, markdownDraft: text };
    },
    switchTo: (draftId: string) => {
      id = draftId;
      controller.initialize(records.get(id) ?? []);
    },
  };
}

describe("draft history controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("keeps distinct unsubmitted drafts and deduplicates identical checkpoints", async () => {
    const { controller, visible, edit } = harness();
    edit("# First draft\n\tindent\n");
    expect(await controller.checkpointBeforeReplacement()).toBe(true);
    expect(await controller.checkpointBeforeReplacement()).toBe(true);
    edit("# Second draft");
    expect(await controller.checkpointBeforeReplacement()).toBe(true);
    expect(visible().map((item) => item.markdownDraft)).toEqual([
      "# Second draft",
      "# First draft\n\tindent\n",
    ]);
  });

  it("recreates a matching checkpoint if another tab removed it", async () => {
    const { controller, records, visible } = harness();
    expect(await controller.checkpointBeforeReplacement()).toBe(true);
    const previous = visible()[0].id;
    records.clear();
    expect(await controller.checkpointBeforeReplacement()).toBe(true);
    expect(visible()[0].id).not.toBe(previous);
  });

  it("keeps pending history writes on their original draft after switching", async () => {
    const { controller, records, visible, edit, switchTo } = harness();
    edit("older draft");
    const saving = controller.save({ automatic: false });
    switchTo("second");
    await saving;
    expect(visible()).toEqual([]);
    expect(records.get("first")?.[0]?.markdownDraft).toBe("older draft");
    edit("newer draft");
    expect(await controller.save({ automatic: false })).toBe(true);
    expect(records.get("second")?.[0]?.markdownDraft).toBe("newer draft");
  });

  it("reports full and failed checkpoints without losing existing history", async () => {
    const { controller, append, setState, edit, visible } = harness();
    expect(await controller.save({ automatic: false })).toBe(true);
    const history = visible();
    append.mockResolvedValueOnce({ status: "full", history });
    expect(await controller.save({ automatic: false })).toBe(false);
    expect(setState).toHaveBeenLastCalledWith("full");
    append.mockRejectedValueOnce(new DOMException("full", "QuotaExceededError"));
    edit("not saved");
    expect(await controller.checkpointBeforeReplacement()).toBe(false);
    expect(setState).toHaveBeenLastCalledWith("error");
    expect(visible()).toEqual(history);
  });

  it("allows only one automatic write at the save interval", async () => {
    const { controller, append, edit } = harness();
    edit("first automatic");
    controller.maybeSaveAutomatic();
    expect(append).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    controller.maybeSaveAutomatic();
    controller.maybeSaveAutomatic();
    expect(append).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
  });
});
