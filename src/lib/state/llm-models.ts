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

export const openRouterPublicCatalogTtlMs = 15 * 60_000;
type CatalogMode = "weekly" | "all";
type CatalogEntry = { fetchedAt: number; models: OpenRouterModelOption[] };
const publicCatalogKey = "dc-code-paste:openrouter-public-catalog:v1:";

function isFresh(entry: CatalogEntry | undefined): entry is CatalogEntry {
  return Boolean(
    entry &&
    entry.fetchedAt <= Date.now() &&
    Date.now() - entry.fetchedAt < openRouterPublicCatalogTtlMs,
  );
}

function readPublicCatalog(
  storage: Storage | undefined,
  mode: CatalogMode,
): CatalogEntry | undefined {
  try {
    const raw = storage?.getItem(publicCatalogKey + mode);
    if (!raw || raw.length > 2_000_000) return;
    const entry = JSON.parse(raw) as CatalogEntry | null;
    if (
      !entry ||
      !Number.isSafeInteger(entry.fetchedAt) ||
      !isFresh(entry) ||
      !Array.isArray(entry.models)
    )
      return;
    const models: OpenRouterModelOption[] = [];
    for (const model of entry.models) {
      if (!model || typeof model.id !== "string" || !model.id || typeof model.name !== "string")
        return;
      const { id, name, contextLength, maxTokenField } = model;
      models.push({
        id,
        name,
        ...(typeof contextLength === "number" && contextLength > 0 ? { contextLength } : {}),
        ...(maxTokenField === "max_tokens" || maxTokenField === "max_completion_tokens"
          ? { maxTokenField }
          : {}),
      });
    }
    if (models.length) return { fetchedAt: entry.fetchedAt, models };
  } catch {
    // Storage can be unavailable. Network lookup still works.
  }
}

type LlmModelOptions = {
  getApiKey: () => string;
  getTopWeeklyOnly: () => boolean;
  setModels: (models: OpenRouterModelOption[]) => void;
  setState: (state: OpenRouterModelState) => void;
  setError: (error: string) => void;
  setAutocompleteOpen: (open: boolean) => void;
  getPublicStorage?: () => Storage | undefined;
  request?: RequestModels;
};

export function createLlmModelController({
  getApiKey,
  getTopWeeklyOnly,
  setModels,
  setState,
  setError,
  setAutocompleteOpen,
  getPublicStorage = () => undefined,
  request = requestOpenRouterModels,
}: LlmModelOptions) {
  let turn = 0;
  let disposed = false;
  let active: { controller: AbortController; timeoutId: ReturnType<typeof setTimeout> } | undefined;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  const publicCatalog = new Map<CatalogMode, CatalogEntry>();
  const userCatalog = new Map<CatalogMode, CatalogEntry>();
  let catalogKey = "";

  function getPublicCatalog(mode: CatalogMode) {
    const cached = publicCatalog.get(mode);
    if (isFresh(cached)) return cached;
    const stored = readPublicCatalog(getPublicStorage(), mode);
    if (stored) publicCatalog.set(mode, stored);
    return stored;
  }

  function savePublicCatalog(mode: CatalogMode, entry: CatalogEntry) {
    publicCatalog.set(mode, entry);
    try {
      const raw = JSON.stringify(entry);
      if (raw.length <= 2_000_000) getPublicStorage()?.setItem(publicCatalogKey + mode, raw);
    } catch {
      // The current tab can still reuse the public result.
    }
  }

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

  function invalidateAuth() {
    cancel();
    catalogKey = "";
    userCatalog.clear();
    if (disposed) return;
    const cached = getPublicCatalog(getTopWeeklyOnly() ? "weekly" : "all");
    setModels(cached?.models ?? []);
    setState("idle");
    setError("");
  }

  async function refresh(force = true) {
    cancel();
    if (disposed) return;

    const apiKey = getApiKey().trim();
    if (apiKey !== catalogKey) {
      userCatalog.clear();
      catalogKey = apiKey;
    }
    const mode = getTopWeeklyOnly() ? "weekly" : "all";
    const cached = apiKey ? userCatalog.get(mode) : getPublicCatalog(mode);
    if (!force && isFresh(cached)) {
      setModels(cached.models);
      setState("loaded");
      setError("");
      openAutocomplete();
      return;
    }
    if (!apiKey && publicCatalog.has(mode) && !cached) setModels([]);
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
    const limit = mode === "weekly" ? openRouterTopWeeklyModelLimit : undefined;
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
        const cachedPublic = force ? undefined : getPublicCatalog(mode);
        models =
          cachedPublic?.models ??
          (await Promise.race([request("", { limit, signal: controller.signal }), interrupted]));
        state = "fallback";
        if (!cachedPublic && models.length > 0 && isCurrent(currentTurn, controller)) {
          savePublicCatalog(mode, { fetchedAt: Date.now(), models });
        }
      }
      if (!isCurrent(currentTurn, controller)) return;
      if (state === "loaded" && models.length > 0) {
        const entry = { fetchedAt: Date.now(), models };
        if (apiKey) userCatalog.set(mode, entry);
        else savePublicCatalog(mode, entry);
      }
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
    invalidateAuth();
    clearBlurTimer();
  }

  return {
    refresh,
    cancel,
    invalidateAuth,
    openAutocomplete,
    closeAutocomplete,
    closeAutocompleteSoon,
    dispose,
  };
}
