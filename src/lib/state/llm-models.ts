import {
  autocompleteLlmModelOptions,
  llmModelAutocompleteLimit,
  openRouterTopWeeklyModelLimit,
  requestOpenRouterModels,
  type OpenRouterModelOption,
  type OpenRouterModelRequestOptions,
} from "#lib/editor/llm-generation.ts";

export type OpenRouterModelState = "idle" | "loading" | "loaded" | "fallback" | "error";

const modelAuthorLabels = new Map([
  ["anthropic", "Anthropic (Claude)"],
  ["google", "Google (Gemini)"],
  ["openai", "OpenAI"],
]);

function modelAuthor(id: string) {
  const separator = id.indexOf("/");
  return separator > 0 && separator < id.length - 1 ? id.slice(0, separator) : "";
}

export function listOpenRouterModelAuthors(models: OpenRouterModelOption[]) {
  const labels = new Map<string, string>();
  for (const model of models) {
    const author = modelAuthor(model.id);
    if (!author) continue;

    const displayName = model.name.includes(": ") ? model.name.split(": ", 1)[0].trim() : "";
    const knownLabel = modelAuthorLabels.get(author);
    if (!labels.has(author) || (labels.get(author) === author && displayName)) {
      labels.set(author, knownLabel ?? (displayName || author));
    }
  }
  return Array.from(labels, ([id, label]) => ({ id, label })).sort((a, b) =>
    a.label.localeCompare(b.label),
  );
}

export function autocompleteOpenRouterModels(
  models: OpenRouterModelOption[],
  query: string,
  author: string,
  showInitialOptions: boolean,
) {
  const matches = author ? models.filter((model) => modelAuthor(model.id) === author) : models;
  return autocompleteLlmModelOptions(matches, query, {
    limit:
      !query.trim() && (showInitialOptions || author)
        ? openRouterTopWeeklyModelLimit
        : llmModelAutocompleteLimit,
    showInitialOptions: showInitialOptions || Boolean(author),
  });
}

type RequestModels = (
  apiKey: string,
  options: OpenRouterModelRequestOptions,
) => Promise<OpenRouterModelOption[]>;

type LlmModelOptions = {
  getApiKey: () => string;
  getTopWeeklyOnly: () => boolean;
  setModels: (models: OpenRouterModelOption[]) => void;
  setState: (state: OpenRouterModelState) => void;
  setError: (error: string) => void;
  setAutocompleteOpen: (open: boolean) => void;
  request?: RequestModels;
};

export function createLlmModelController({
  getApiKey,
  getTopWeeklyOnly,
  setModels,
  setState,
  setError,
  setAutocompleteOpen,
  request = requestOpenRouterModels,
}: LlmModelOptions) {
  let turn = 0;
  let disposed = false;
  let active: { controller: AbortController; timeoutId: ReturnType<typeof setTimeout> } | undefined;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;

  function isCurrent(currentTurn: number, controller: AbortController) {
    return (
      !disposed &&
      currentTurn === turn &&
      active?.controller === controller &&
      !controller.signal.aborted
    );
  }

  function clearBlurTimer() {
    if (blurTimer !== undefined) clearTimeout(blurTimer);
    blurTimer = undefined;
  }

  function openAutocomplete() {
    if (disposed) return;
    clearBlurTimer();
    setAutocompleteOpen(true);
  }

  function closeAutocomplete() {
    clearBlurTimer();
    if (!disposed) setAutocompleteOpen(false);
  }

  function closeAutocompleteSoon() {
    if (disposed) return;
    clearBlurTimer();
    blurTimer = setTimeout(() => {
      blurTimer = undefined;
      closeAutocomplete();
    }, 120);
  }

  function cancel() {
    turn += 1;
    const wasLoading = active !== undefined;
    if (active) {
      clearTimeout(active.timeoutId);
      active.controller.abort();
    }
    active = undefined;
    closeAutocomplete();
    if (wasLoading && !disposed) setState("idle");
  }

  async function refresh() {
    cancel();
    if (disposed) return;

    const currentTurn = turn;
    const controller = new AbortController();
    let rejectAbort!: (reason: unknown) => void;
    const interrupted = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });
    const onAbort = () => rejectAbort(controller.signal.reason);
    controller.signal.addEventListener("abort", onAbort, { once: true });
    const entry = {
      controller,
      timeoutId: setTimeout(() => {
        controller.abort(new DOMException("Model lookup timed out", "TimeoutError"));
      }, 15_000),
    };
    active = entry;
    const apiKey = getApiKey();
    const limit = getTopWeeklyOnly() ? openRouterTopWeeklyModelLimit : undefined;
    setState("loading");
    setError("");

    try {
      let models: OpenRouterModelOption[];
      let state: "loaded" | "fallback" = "loaded";
      try {
        models = await Promise.race([
          request(apiKey, { limit, signal: controller.signal }),
          interrupted,
        ]);
      } catch (error) {
        if (!apiKey.trim() || !isCurrent(currentTurn, controller)) throw error;
        models = await Promise.race([
          request("", { limit, signal: controller.signal }),
          interrupted,
        ]);
        state = "fallback";
      }
      if (!isCurrent(currentTurn, controller)) return;
      setModels(models);
      setState(models.length > 0 ? state : "error");
      setError(models.length > 0 ? "" : "사용 가능한 모델 없음");
      openAutocomplete();
    } catch (error) {
      if (disposed || currentTurn !== turn || active !== entry) return;
      setState("error");
      setError(
        controller.signal.aborted &&
          controller.signal.reason instanceof Error &&
          controller.signal.reason.name === "TimeoutError"
          ? "모델 목록 요청 시간이 초과됐습니다. 다시 불러와 주세요."
          : error instanceof Error
            ? error.message
            : "OpenRouter 모델 목록을 불러오지 못했습니다.",
      );
    } finally {
      clearTimeout(entry.timeoutId);
      controller.signal.removeEventListener("abort", onAbort);
      if (active === entry) active = undefined;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel();
    clearBlurTimer();
  }

  return {
    refresh,
    cancel,
    openAutocomplete,
    closeAutocomplete,
    closeAutocompleteSoon,
    dispose,
  };
}
