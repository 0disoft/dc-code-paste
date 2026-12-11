export type LlmRequestInput = {
  apiKey: string;
  model: string;
  openRouterMaxTokenField?: ChatMaxTokenField;
  userPrompt: string;
  authoringPrompt: string;
  siteUrl?: string;
  appTitle?: string;
  signal?: AbortSignal;
};

export type LlmMarkdownResult = {
  markdown: string;
  completionState: "complete" | "incomplete" | "blocked";
  finishReason: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
};

export const openRouterMaxCompletionTokens = 4500;
const maxLlmPromptChars = 20_000;
const maxLlmResponseChars = 1_000_000;
const maxOpenRouterCatalogChars = 8_000_000;

export type OpenRouterModelOption = {
  id: string;
  name: string;
  contextLength?: number;
  maxTokenField?: ChatMaxTokenField;
};

export type OpenRouterModelRequestOptions = {
  limit?: number;
  signal?: AbortSignal;
};

export type LlmModelAutocompleteOption = {
  id: string;
  name?: string;
};

type LlmFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type ChatMaxTokenField = "max_tokens" | "max_completion_tokens";

const openRouterModelsWithCompletionLimit = [
  "openai/gpt-6.2-sol",
  "openai/gpt-6.2-astra",
  "anthropic/claude-sonnet-5.5",
  "anthropic/claude-opus-5.5",
];

export const fallbackOpenRouterModelIds = [
  ...openRouterModelsWithCompletionLimit,
  "google/gemini-4-neon",
  "google/gemini-4-hydrogen",
  "deepseek/deepseek-v4.1-flash",
];

export function normalizeGeneratedMarkdown(value: string) {
  const trimmed = value.trim();
  const lines = trimmed.split(/\r?\n/);
  const wrapper = /^(`{3,}|~{3,})[ \t]*(markdown|md)?[ \t]*$/i.exec(lines[0] ?? "");
  if (!wrapper) return trimmed;

  const [, outer, label] = wrapper;
  let nestedLength = 0;
  for (let index = 1; index < lines.length; index += 1) {
    const match = /^(`{3,}|~{3,})(.*)$/.exec(lines[index].trim());
    if (!match || match[1][0] !== outer[0] || match[1].length < outer.length) continue;
    const [, marker, info] = match;

    // Models sometimes put an annotated code fence inside a Markdown wrapper
    // without making the outer delimiter longer than the inner one.
    if (nestedLength) {
      if (!info && marker.length >= nestedLength) nestedLength = 0;
    } else if (info) {
      if (label) nestedLength = marker.length;
    } else {
      return index === lines.length - 1 ? lines.slice(1, index).join("\n").trim() : trimmed;
    }
  }
  return trimmed;
}

export function buildLlmAuthoringMessages(authoringPrompt: string, userPrompt: string) {
  return {
    system: [
      authoringPrompt.trim(),
      "",
      "위 규칙을 우선 적용해서 dc-code-paste Markdown 본문만 작성해라.",
      "인사말, 확인 질문, 코드펜스 바깥 설명, 사족은 출력하지 마라.",
      "응답 전체가 Markdown 입력창에 바로 들어갈 수 있어야 한다.",
    ].join("\n"),
    user: userPrompt.trim(),
  };
}

export const openRouterTopWeeklyModelLimit = 80;
export const llmModelAutocompleteMinQueryLength = 2;
export const llmModelAutocompleteLimit = 8;

export async function requestLlmMarkdown(
  input: LlmRequestInput,
  fetcher: LlmFetch = globalThis.fetch.bind(globalThis),
) {
  const apiKey = input.apiKey.trim();
  const model = input.model.trim();
  const userPrompt = input.userPrompt.trim();
  if (!apiKey || !model || !userPrompt) {
    throw new Error("API 키, 모델, 요청을 모두 입력해야 합니다.");
  }

  if (userPrompt.length > maxLlmPromptChars) {
    throw new Error(`요청은 ${maxLlmPromptChars.toLocaleString()}자 이내로 입력해 주세요.`);
  }

  const messages = buildLlmAuthoringMessages(input.authoringPrompt, userPrompt);

  const raw = await requestOpenRouter(input, messages, fetcher);
  const result = { ...raw, markdown: normalizeGeneratedMarkdown(raw.markdown) };

  if (!result.markdown) {
    throw new Error(
      result.completionState === "complete"
        ? "LLM 응답이 비어 있습니다."
        : `LLM 응답이 ${result.finishReason} 사유로 중단됐고 생성된 글이 없습니다.`,
    );
  }

  return result;
}

export async function requestOpenRouterModels(
  apiKey = "",
  options: OpenRouterModelRequestOptions = {},
  fetcher: LlmFetch = globalThis.fetch.bind(globalThis),
) {
  const trimmedKey = apiKey.trim();
  const url = new URL(
    trimmedKey ? "https://openrouter.ai/api/v1/models/user" : "https://openrouter.ai/api/v1/models",
  );
  url.searchParams.set("output_modalities", "text");
  url.searchParams.set("sort", "top-weekly");

  const response = await fetcher(url.toString(), {
    method: "GET",
    headers: trimmedKey ? { Authorization: `Bearer ${trimmedKey}` } : undefined,
    signal: options.signal,
  });

  const payload = await readJsonResponse(response, maxOpenRouterCatalogChars);
  return extractOpenRouterModels(payload, options);
}

export function autocompleteLlmModelOptions(
  models: LlmModelAutocompleteOption[],
  query: string,
  options: {
    limit?: number;
    minQueryLength?: number;
    showInitialOptions?: boolean;
  } = {},
) {
  const minQueryLength = options.minQueryLength ?? llmModelAutocompleteMinQueryLength;
  const limit = options.limit ?? llmModelAutocompleteLimit;
  const normalizedQuery = normalizeAutocompleteText(query);

  if (limit <= 0) {
    return [];
  }

  if (normalizedQuery.length === 0) {
    return options.showInitialOptions
      ? models
          .map((model) => {
            const id = model.id.trim();
            const name = model.name?.trim() || id;

            return id ? { id, name } : null;
          })
          .filter((model): model is { id: string; name: string } => model !== null)
          .slice(0, limit)
      : [];
  }

  if (normalizedQuery.length < minQueryLength) {
    return [];
  }

  const queryParts = normalizedQuery.split(" ").filter(Boolean);

  return models
    .map((model, index) => {
      const id = model.id.trim();
      const name = model.name?.trim() || id;
      const haystack = normalizeAutocompleteText(`${id} ${name}`);

      if (queryParts.some((part) => !haystack.includes(part))) {
        return null;
      }

      const normalizedId = normalizeAutocompleteText(id);
      const normalizedName = normalizeAutocompleteText(name);
      const startsWithQuery =
        normalizedId.startsWith(normalizedQuery) || normalizedName.startsWith(normalizedQuery);
      const wordStartsWithQuery = haystack
        .split(" ")
        .some((word) => word.startsWith(normalizedQuery));

      return {
        id,
        name,
        index,
        score: startsWithQuery ? 0 : wordStartsWithQuery ? 1 : 2,
      };
    })
    .filter(
      (model): model is { id: string; name: string; index: number; score: number } =>
        model !== null,
    )
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .slice(0, limit)
    .map(({ id, name }) => ({ id, name }));
}

async function requestOpenRouter(
  input: LlmRequestInput,
  messages: ReturnType<typeof buildLlmAuthoringMessages>,
  fetcher: LlmFetch,
) {
  const model = input.model.trim();
  const maxTokenField =
    input.openRouterMaxTokenField ??
    (openRouterModelsWithCompletionLimit.includes(model) ? "max_completion_tokens" : "max_tokens");
  const response = await fetcher("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal: input.signal,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${input.apiKey.trim()}`,
      "HTTP-Referer": input.siteUrl ?? "https://0disoft.github.io/dc-code-paste/",
      "X-Title": input.appTitle ?? "dc-code-paste",
    },
    body: JSON.stringify({
      model,
      [maxTokenField]: openRouterMaxCompletionTokens,
      messages: [
        { role: "system", content: messages.system },
        { role: "user", content: messages.user },
      ],
    }),
  });

  const payload = await readJsonResponse(response, maxLlmResponseChars);
  return extractOpenRouterCompletion(payload);
}

async function readJsonResponse(response: Response, maxChars = maxLlmResponseChars) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`LLM 요청 실패 (${response.status}): ${httpFailureGuidance(response.status)}`);
  }
  if (!response.body) return {};

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      const chunk = decoder.decode(value, { stream: !done });
      if (chunk.length > maxChars - text.length) {
        void reader.cancel().catch(() => undefined);
        throw new Error("LLM 응답이 허용 크기를 초과했습니다.");
      }
      text += chunk;
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  let payload: unknown = {};

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error("LLM 응답이 올바른 JSON 형식이 아닙니다.");
    }
  }

  return payload;
}

function httpFailureGuidance(status: number) {
  if (status === 401) return "API 키를 확인해 주세요.";
  if (status === 403) return "이 모델을 사용할 권한이 있는지 확인해 주세요.";
  if (status === 404) return "모델명과 제공자 설정을 확인해 주세요.";
  if (status === 429) return "요청이 많습니다. 잠시 후 다시 시도해 주세요.";
  if (status >= 500) return "제공자 응답에 문제가 있습니다. 잠시 후 다시 시도해 주세요.";
  return "키, 모델명, 제공자 설정을 확인해 주세요.";
}

function extractOpenAiCompatibleText(payload: unknown) {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) {
    throw new Error("LLM 응답 형식을 읽을 수 없습니다.");
  }

  const firstChoice = payload.choices[0];
  const message = isRecord(firstChoice) ? firstChoice.message : undefined;
  const content = isRecord(message) ? message.content : undefined;

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : ""))
      .join("");
  }

  throw new Error("LLM 응답 본문이 비어 있습니다.");
}

function extractOpenRouterCompletion(payload: unknown): LlmMarkdownResult {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || !isRecord(payload.choices[0])) {
    throw new Error("OpenRouter 응답 형식을 읽을 수 없습니다.");
  }

  const choice = payload.choices[0];
  const finishReason =
    typeof choice.finish_reason === "string" &&
    ["stop", "length", "content_filter", "error", "tool_calls", "function_call"].includes(
      choice.finish_reason,
    )
      ? choice.finish_reason
      : "unknown";
  const completionState =
    finishReason === "stop"
      ? "complete"
      : finishReason === "content_filter" || finishReason === "error"
        ? "blocked"
        : "incomplete";
  const usage = isRecord(payload.usage) ? payload.usage : null;
  const positiveCount = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

  return {
    markdown: extractOpenAiCompatibleText(payload),
    completionState,
    finishReason,
    ...(usage
      ? {
          usage: {
            promptTokens: positiveCount(usage.prompt_tokens),
            completionTokens: positiveCount(usage.completion_tokens),
            totalTokens: positiveCount(usage.total_tokens),
          },
        }
      : {}),
  };
}

function extractOpenRouterModels(
  payload: unknown,
  options: OpenRouterModelRequestOptions = {},
): OpenRouterModelOption[] {
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error("OpenRouter 모델 목록 형식을 읽을 수 없습니다.");
  }

  const models = payload.data
    .map((item): OpenRouterModelOption | null => {
      if (!isRecord(item) || typeof item.id !== "string" || !item.id.trim()) {
        return null;
      }

      // OpenRouter provides batch-only IDs and announced sunset dates in the live catalog.
      if (
        item.id.endsWith(":batch") ||
        (typeof item.expiration_date === "string" && item.expiration_date.trim())
      ) {
        return null;
      }

      const architecture = isRecord(item.architecture) ? item.architecture : {};
      const inputModalities = Array.isArray(architecture.input_modalities)
        ? architecture.input_modalities
        : [];
      const outputModalities = Array.isArray(architecture.output_modalities)
        ? architecture.output_modalities
        : [];

      if (inputModalities.length > 0 && !inputModalities.includes("text")) {
        return null;
      }

      if (outputModalities.length > 0 && !outputModalities.includes("text")) {
        return null;
      }

      const parameters: unknown[] = Array.isArray(item.supported_parameters)
        ? item.supported_parameters
        : [];
      const maxTokenField = parameters.includes("max_completion_tokens")
        ? "max_completion_tokens"
        : parameters.includes("max_tokens")
          ? "max_tokens"
          : undefined;
      return {
        id: item.id,
        name: typeof item.name === "string" ? item.name : item.id,
        contextLength: typeof item.context_length === "number" ? item.context_length : undefined,
        ...(maxTokenField ? { maxTokenField } : {}),
      };
    })
    .filter((model): model is OpenRouterModelOption => model !== null);

  return typeof options.limit === "number" ? models.slice(0, Math.max(0, options.limit)) : models;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeAutocompleteText(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[/:._-]+/g, " ")
    .replace(/\s+/g, " ");
}
