import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  OpenRouterModelOption,
  OpenRouterModelRequestOptions,
} from "#lib/editor/llm-generation.ts";
import {
  autocompleteOpenRouterModels,
  createLlmModelController,
  listOpenRouterModelAuthors,
  type OpenRouterModelState,
} from "#lib/state/llm-models.ts";

type RequestModels = (
  apiKey: string,
  options: OpenRouterModelRequestOptions,
) => Promise<OpenRouterModelOption[]>;

function deferred() {
  let resolve!: (value: OpenRouterModelOption[]) => void;
  const promise = new Promise<OpenRouterModelOption[]>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(request: RequestModels) {
  const setModels = vi.fn<(models: OpenRouterModelOption[]) => void>();
  const setState = vi.fn<(state: OpenRouterModelState) => void>();
  const setError = vi.fn<(error: string) => void>();
  const setAutocompleteOpen = vi.fn<(open: boolean) => void>();
  let apiKey = "";
  const controller = createLlmModelController({
    getApiKey: () => apiKey,
    getTopWeeklyOnly: () => true,
    setModels,
    setState,
    setError,
    setAutocompleteOpen,
    request,
  });
  return {
    controller,
    setModels,
    setState,
    setError,
    setAutocompleteOpen,
    setApiKey: (value: string) => {
      apiKey = value;
    },
  };
}

describe("OpenRouter model author filters", () => {
  const catalog = [
    { id: "openai/gpt", name: "GPT" },
    { id: "anthropic/claude", name: "Claude" },
    { id: "google/gemini", name: "Google: Gemini" },
    { id: "new-maker/first", name: "First" },
    { id: "new-maker/second", name: "New Maker: Second" },
    { id: "router-alias", name: "Router Alias" },
    { id: "unbranded/model", name: "Model" },
  ];

  it("lists only catalog authors with named aliases and labels for new or unbranded authors", () => {
    expect(listOpenRouterModelAuthors(catalog)).toEqual([
      { id: "anthropic", label: "Anthropic (Claude)" },
      { id: "google", label: "Google (Gemini)" },
      { id: "new-maker", label: "New Maker" },
      { id: "openai", label: "OpenAI" },
      { id: "unbranded", label: "unbranded" },
    ]);
  });

  it("filters by model ID author before applying the search result limit", () => {
    const models = [
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `new-maker/first-${index}`,
        name: "OpenAI: GPT",
      })),
      ...catalog,
    ];
    expect(autocompleteOpenRouterModels(models, "gpt", "openai", false)).toEqual([catalog[0]]);
    expect(autocompleteOpenRouterModels(models, "gpt", "anthropic", false)).toEqual([]);
    expect(autocompleteOpenRouterModels(models, "", "new-maker", false)).toEqual(
      models.filter(({ id }) => id.startsWith("new-maker/")),
    );
    expect(autocompleteOpenRouterModels(models, "", "", false)).toEqual([]);
  });
});

describe("LLM model lookup lifecycle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("aborts an older lookup and publishes only the latest result", async () => {
    const first = deferred();
    const second = deferred();
    const request = vi
      .fn<RequestModels>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { controller, setModels, setState } = harness(request);
    const oldRun = controller.refresh();
    const oldSignal = request.mock.calls[0][1].signal;
    const newRun = controller.refresh();
    expect(oldSignal?.aborted).toBe(true);
    first.resolve([{ id: "old", name: "old" }]);
    await oldRun;
    expect(setModels).not.toHaveBeenCalled();
    second.resolve([{ id: "new", name: "new" }]);
    await newRun;
    expect(setModels).toHaveBeenCalledExactlyOnceWith([{ id: "new", name: "new" }]);
    expect(setState).toHaveBeenLastCalledWith("loaded");
  });

  it("falls back to public models after an authenticated request fails", async () => {
    const request = vi
      .fn<RequestModels>()
      .mockRejectedValueOnce(new Error("unauthorized"))
      .mockResolvedValueOnce([{ id: "public", name: "public" }]);
    const { controller, setApiKey, setModels, setState } = harness(request);
    setApiKey("test-key");
    await controller.refresh();
    expect(request.mock.calls.map(([key]) => key)).toEqual(["test-key", ""]);
    expect(setModels).toHaveBeenCalledExactlyOnceWith([{ id: "public", name: "public" }]);
    expect(setState).toHaveBeenLastCalledWith("fallback");
  });

  it("returns to idle after closing during a lookup so reopening can retry", async () => {
    const first = deferred();
    const second = deferred();
    const request = vi
      .fn<RequestModels>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { controller, setModels, setState } = harness(request);
    const oldRun = controller.refresh();
    controller.cancel();
    expect(setState).toHaveBeenLastCalledWith("idle");
    first.resolve([{ id: "old", name: "old" }]);
    await oldRun;
    const newRun = controller.refresh();
    second.resolve([{ id: "new", name: "new" }]);
    await newRun;
    expect(setModels).toHaveBeenCalledExactlyOnceWith([{ id: "new", name: "new" }]);
    expect(setState).toHaveBeenLastCalledWith("loaded");
  });

  it("clears the blur timer and suppresses a late response after disposal", async () => {
    const pending = deferred();
    const request = vi.fn<RequestModels>(() => pending.promise);
    const { controller, setModels, setState, setAutocompleteOpen } = harness(request);
    controller.openAutocomplete();
    controller.closeAutocompleteSoon();
    const run = controller.refresh();
    const signal = request.mock.calls[0][1].signal;
    controller.dispose();
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    pending.resolve([{ id: "late", name: "late" }]);
    await run;
    expect(setModels).not.toHaveBeenCalled();
    expect(setState).toHaveBeenCalledExactlyOnceWith("loading");
    expect(setAutocompleteOpen.mock.calls.map(([open]) => open)).toEqual([true, false]);
  });

  it("finishes a stalled lookup at its deadline and ignores its late result after retry", async () => {
    const first = deferred();
    const second = deferred();
    const request = vi
      .fn<RequestModels>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { controller, setModels, setState, setError } = harness(request);
    const oldRun = controller.refresh();
    try {
      await vi.advanceTimersByTimeAsync(15_000);
      expect(setState).toHaveBeenLastCalledWith("error");
      expect(setError).toHaveBeenLastCalledWith(
        "모델 목록 요청 시간이 초과됐습니다. 다시 불러와 주세요.",
      );
      expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
      await oldRun;
      const newRun = controller.refresh();
      second.resolve([{ id: "current", name: "current" }]);
      await newRun;
      first.resolve([{ id: "obsolete", name: "obsolete" }]);
      await Promise.resolve();
      expect(setModels).toHaveBeenCalledExactlyOnceWith([{ id: "current", name: "current" }]);
      expect(setState).toHaveBeenLastCalledWith("loaded");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      first.resolve([]);
      second.resolve([]);
      controller.dispose();
      await oldRun;
    }
  });

  it("shares one deadline across authenticated and public fallback lookups", async () => {
    const publicResult = deferred();
    const request = vi
      .fn<RequestModels>()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error("unauthorized")), 10_000);
          }),
      )
      .mockReturnValueOnce(publicResult.promise);
    const { controller, setApiKey, setState, setError, setModels } = harness(request);
    setApiKey("test-key");
    const run = controller.refresh();
    try {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(request.mock.calls.map(([key]) => key)).toEqual(["test-key", ""]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(setState).toHaveBeenLastCalledWith("error");
      expect(setError).toHaveBeenLastCalledWith(
        "모델 목록 요청 시간이 초과됐습니다. 다시 불러와 주세요.",
      );
      await run;
      publicResult.resolve([{ id: "obsolete", name: "obsolete" }]);
      await Promise.resolve();
      expect(setModels).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      publicResult.resolve([]);
      controller.dispose();
      await run;
    }
  });
});
