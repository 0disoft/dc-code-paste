import { describe, expect, it, vi } from "vitest";
import { reviewMarkdownImport } from "#lib/editor/markdown-import.ts";
import {
  autocompleteLlmModelOptions,
  buildLlmAuthoringMessages,
  defaultModelForProvider,
  llmProviders,
  normalizeGeneratedMarkdown,
  openRouterMaxCompletionTokens,
  openCodeGoModelIds,
  openRouterTopWeeklyModelLimit,
  requestLlmMarkdown,
  requestOpenRouterModels,
  umansModelIds,
} from "../../src/lib/editor/llm-generation";

type MockFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(payload: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

describe("llm-generation", () => {
  it("builds a direct authoring prompt", () => {
    const messages = buildLlmAuthoringMessages("LLM guide body", "Go 반복문 글 써줘");

    expect(messages.system).toContain("LLM guide body");
    expect(messages.system).toContain("dc-code-paste Markdown 본문만");
    expect(messages.user).toBe("Go 반복문 글 써줘");
  });

  it("strips a surrounding markdown fence from model output", () => {
    expect(normalizeGeneratedMarkdown("```markdown\n# 제목\n본문\n```")).toBe("# 제목\n본문");
  });

  it("unwraps longer and tilde fences and preserves standalone fenced examples", () => {
    const body = "# 샘플\n\n```fairyc\nfn start() {}\n```";
    expect(normalizeGeneratedMarkdown("````markdown\n" + body + "\n````")).toBe(body);
    expect(normalizeGeneratedMarkdown("~~~ markdown\r\n# 제목\r\n~~~")).toBe("# 제목");
    const article = "```markdown\n# 예제\n```\n\n본문\n\n```go\nfunc main() {}\n```";
    expect(normalizeGeneratedMarkdown(article)).toBe(article);
  });

  it("keeps headings, code blocks, and trailing paragraphs in a generated Markdown wrapper", async () => {
    const markdown = "# 초안\n\n```fairyc\nret 1;\n```\n\n```browniec\nret 2;\n```\n\n마무리";
    const { markdown: actual } = await requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "mock",
        model: "mock",
        userPrompt: "글 작성",
        authoringPrompt: "가이드",
      },
      async () =>
        jsonResponse({
          choices: [
            { finish_reason: "stop", message: { content: "```markdown\n" + markdown + "\n```" } },
          ],
        }),
    );
    expect(actual).toBe(markdown);
    const reviewed = reviewMarkdownImport(actual);
    expect(reviewed.diagnostics).toEqual([]);
    expect(reviewed.document.content?.map((node) => node.type)).toEqual([
      "heading",
      "codeBlock",
      "codeBlock",
      "paragraph",
    ]);
  });

  it.each([
    {
      name: "generation",
      maxChars: 1_000_000,
      request: (fetcher: MockFetch) =>
        requestLlmMarkdown(
          {
            provider: "openrouter",
            apiKey: "mock",
            model: "mock",
            userPrompt: "글 작성",
            authoringPrompt: "가이드",
          },
          fetcher,
        ),
    },
    {
      name: "catalog",
      maxChars: 8_000_000,
      request: (fetcher: MockFetch) => requestOpenRouterModels("", {}, fetcher),
    },
  ])(
    "cancels the $name stream as soon as its response exceeds the limit",
    async ({ maxChars, request }) => {
      const chunk = new Uint8Array(maxChars / 2 + 1).fill(32);
      const cancel = vi.fn<() => void>();
      let reads = 0;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            reads += 1;
            if (reads <= 2) controller.enqueue(chunk);
            else controller.close();
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
      await expect(request(async () => new Response(body))).rejects.toThrow(
        "LLM 응답이 허용 크기를 초과했습니다.",
      );
      expect(reads).toBe(2);
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it("decodes catalog text when a multibyte character spans stream chunks", async () => {
    const prefix = '{"data":[{"id":"test/model","name":"';
    const encoder = new TextEncoder();
    const payload = encoder.encode(prefix + '한글"}]}');
    const split = encoder.encode(prefix).length + 1;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload.subarray(0, split));
        controller.enqueue(payload.subarray(split));
        controller.close();
      },
    });
    await expect(requestOpenRouterModels("", {}, async () => new Response(body))).resolves.toEqual([
      { id: "test/model", name: "한글" },
    ]);
  });

  it("keeps built-in provider model suggestions current", () => {
    expect(openCodeGoModelIds).toContain("qwen4-max");
    expect(openCodeGoModelIds).not.toContain("minimax-m2.5");
    expect(umansModelIds).toContain("umans/umans-kimi-k3.1-pro");
    expect(umansModelIds).not.toContain("umans/umans-glm-5.1");
    expect(llmProviders.find((provider) => provider.id === "umans")).toMatchObject({
      requiresApiKey: false,
      supportsBrowserGeneration: false,
      browserGenerationBlockedReason: "서버 프록시 필요",
    });
    for (const provider of llmProviders) {
      expect(provider.models[0]).toBe(defaultModelForProvider(provider.id));
      expect(new Set(provider.models).size).toBe(provider.models.length);
    }
    expect(
      Object.fromEntries(llmProviders.map(({ id }) => [id, defaultModelForProvider(id)])),
    ).toEqual({
      openrouter: "openai/gpt-6.2-sol",
      "opencode-go": "glm-5.4",
      umans: "umans/umans-coder",
      openai: "gpt-6.2-sol",
      anthropic: "claude-sonnet-5-5",
      gemini: "gemini-4-neon",
      deepseek: "deepseek-flash",
      mistral: "mistral-large-4-0",
      groq: "openai/gpt-oss-120b",
      cerebras: "gpt-oss-120b",
      xai: "grok-4.7",
      perplexity: "openai/gpt-6.2-sol",
    });
    const models = llmProviders.flatMap((provider) => provider.models);
    for (const removed of [
      "openai/gpt-5.5",
      "claude-sonnet-4-6",
      "gemini-3.1-pro-preview",
      "deepseek-chat",
      "deepseek-reasoner",
      "zai-glm-4.7",
      "sonar-deep-research",
    ])
      expect(models).not.toContain(removed);
    expect(
      llmProviders
        .filter((provider) =>
          [
            "opencode-go",
            "umans",
            "openai",
            "anthropic",
            "gemini",
            "deepseek",
            "mistral",
            "groq",
            "cerebras",
            "xai",
            "perplexity",
          ].includes(provider.id),
        )
        .every((provider) => provider.supportsBrowserGeneration === false),
    ).toBe(true);
  });

  it("autocompletes model IDs and names after a short query", () => {
    const models = [
      { id: "openai/gpt-4.1-mini", name: "GPT-4.1 Mini" },
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
      { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
    ];

    expect(autocompleteLlmModelOptions(models, "gpt mini")).toEqual([
      { id: "openai/gpt-4.1-mini", name: "GPT-4.1 Mini" },
    ]);
    expect(autocompleteLlmModelOptions(models, "claude")).toEqual([
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
    ]);
    expect(autocompleteLlmModelOptions(models, "g")).toEqual([]);
  });

  it("limits model autocomplete results while preserving ranked order", () => {
    const models = [
      { id: "provider/alpha-1", name: "Alpha 1" },
      { id: "provider/alpha-2", name: "Alpha 2" },
      { id: "provider/alpha-3", name: "Alpha 3" },
    ];

    expect(autocompleteLlmModelOptions(models, "alpha", { limit: 2 })).toEqual([
      { id: "provider/alpha-1", name: "Alpha 1" },
      { id: "provider/alpha-2", name: "Alpha 2" },
    ]);
  });

  it("can show initial ranked model options before the user types", () => {
    const models = [
      { id: "provider/rank-1", name: "Rank 1" },
      { id: "provider/rank-2", name: "Rank 2" },
      { id: "provider/rank-3", name: "Rank 3" },
    ];

    expect(autocompleteLlmModelOptions(models, "")).toEqual([]);
    expect(
      autocompleteLlmModelOptions(models, "", {
        limit: 2,
        showInitialOptions: true,
      }),
    ).toEqual([
      { id: "provider/rank-1", name: "Rank 1" },
      { id: "provider/rank-2", name: "Rank 2" },
    ]);
  });

  it("requests OpenRouter through the OpenAI-compatible endpoint", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        choices: [{ finish_reason: "stop", message: { content: ":::hero\n제목\n:::" } }],
        usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
      }),
    );

    const markdown = await requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "sk-or-v1-test",
        model: "openai/gpt-4.1-mini",
        userPrompt: "테스트 글",
        authoringPrompt: "가이드",
        siteUrl: "https://0disoft.github.io/dc-code-paste/",
        appTitle: "dc-code-paste",
      },
      fetcher,
    );

    expect(markdown).toEqual({
      markdown: ":::hero\n제목\n:::",
      completionState: "complete",
      finishReason: "stop",
      usage: { promptTokens: 10, completionTokens: 12, totalTokens: 22 },
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer sk-or-v1-test",
          "HTTP-Referer": "https://0disoft.github.io/dc-code-paste/",
          "X-Title": "dc-code-paste",
        }),
      }),
    );
    const requestBody = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(requestBody.max_tokens).toBe(openRouterMaxCompletionTokens);
  });

  it.each([
    ["openai/gpt-6.2-sol", "max_completion_tokens"],
    ["anthropic/claude-sonnet-5.5", "max_completion_tokens"],
    ["google/gemini-4-neon", "max_tokens"],
    ["deepseek/deepseek-v4.1-flash", "max_tokens"],
    ["custom/model", "max_tokens"],
  ] as const)("sends supported generation parameters for %s", async (model, maxTokenField) => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({ choices: [{ finish_reason: "stop", message: { content: "# 초안" } }] }),
    );
    await requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "key",
        model,
        userPrompt: "요청",
        authoringPrompt: "가이드",
      },
      fetcher,
    );
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ model, [maxTokenField]: openRouterMaxCompletionTokens });
    expect(body).not.toHaveProperty(
      maxTokenField === "max_tokens" ? "max_completion_tokens" : "max_tokens",
    );
    expect(body).not.toHaveProperty("temperature");
  });

  it.each([
    ["length", "incomplete"],
    ["content_filter", "blocked"],
    ["error", "blocked"],
    ["tool_calls", "incomplete"],
  ] as const)("preserves partial text for %s responses", async (finishReason, completionState) => {
    const result = await requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "test-key",
        model: "test/model",
        userPrompt: "글 작성",
        authoringPrompt: "가이드",
      },
      async () =>
        jsonResponse({
          choices: [{ finish_reason: finishReason, message: { content: "# 부분 결과" } }],
        }),
    );

    expect(result).toMatchObject({ markdown: "# 부분 결과", completionState, finishReason });
  });

  it("rejects an empty or malformed response instead of treating it as complete", async () => {
    const input = {
      provider: "openrouter" as const,
      apiKey: "test-key",
      model: "test/model",
      userPrompt: "글 작성",
      authoringPrompt: "가이드",
    };
    await expect(
      requestLlmMarkdown(input, async () => jsonResponse({ choices: [] })),
    ).rejects.toThrow("OpenRouter 응답 형식을 읽을 수 없습니다.");
    await expect(
      requestLlmMarkdown(input, async () =>
        jsonResponse({ choices: [{ finish_reason: "length", message: { content: "" } }] }),
      ),
    ).rejects.toThrow("length 사유로 중단");
  });

  it("passes request cancellation to the provider fetch", async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<MockFetch>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );

    const request = requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "sk-or-v1-test",
        model: "test/model",
        userPrompt: "글 작성",
        authoringPrompt: "가이드",
        signal: controller.signal,
      },
      fetcher,
    );
    expect(fetcher).toHaveBeenCalledWith(
      "https://openrouter.ai/api/v1/chat/completions",
      expect.objectContaining({ signal: controller.signal }),
    );

    controller.abort();
    await expect(request).rejects.toMatchObject({ name: "AbortError" });
  });

  it("preserves the HTTP status for a non-JSON provider error", async () => {
    const fetcher = vi.fn<MockFetch>(
      async () =>
        new Response("upstream timeout", {
          status: 502,
          headers: { "Content-Type": "text/plain" },
        }),
    );

    await expect(
      requestLlmMarkdown(
        {
          provider: "openrouter",
          apiKey: "sk-or-v1-test",
          model: "provider/model",
          userPrompt: "테스트 글",
          authoringPrompt: "가이드",
        },
        fetcher,
      ),
    ).rejects.toThrow(
      "LLM 요청 실패 (502): 제공자 응답에 문제가 있습니다. 잠시 후 다시 시도해 주세요.",
    );
  });

  it.each([400, 401, 403, 404, 429, 502])(
    "keeps HTTP %i errors free of provider body content",
    async (status) => {
      const privateText = "PRIVATE_ECHOED_REQUEST_AND_KEY";
      for (const body of [
        JSON.stringify({ error: { message: privateText } }),
        JSON.stringify({ error: privateText }),
        JSON.stringify({ message: privateText }),
        `<html>${privateText}</html>`,
      ]) {
        const error = await requestLlmMarkdown(
          {
            provider: "openrouter",
            apiKey: "test-key",
            model: "test/model",
            userPrompt: "글 작성",
            authoringPrompt: "가이드",
          },
          async () => new Response(body, { status }),
        ).catch((failure: unknown) => failure);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(`LLM 요청 실패 (${status})`);
        expect((error as Error).message).not.toContain(privateText);
        expect((error as Error).message.length).toBeLessThan(160);
      }
    },
  );

  it("does not read an error body and contains failed cancellation", async () => {
    const cancel = vi.fn<() => Promise<never>>(() =>
      Promise.reject(new Error("PRIVATE_CANCELLATION")),
    );
    const response = new Response(new ReadableStream({ cancel }), { status: 502 });
    const read = vi.spyOn(response, "text").mockRejectedValue(new Error("PRIVATE_READ_FAILURE"));
    const error = await requestOpenRouterModels("", {}, async () => response).catch(
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("LLM 요청 실패 (502)");
    expect((error as Error).message).not.toContain("PRIVATE_");
    expect(read).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not turn unrecognized finish reasons into visible provider text", async () => {
    const result = await requestLlmMarkdown(
      {
        provider: "openrouter",
        apiKey: "test-key",
        model: "test/model",
        userPrompt: "글 작성",
        authoringPrompt: "가이드",
      },
      async () =>
        jsonResponse({
          choices: [
            { finish_reason: "PRIVATE_PROVIDER_DIAGNOSTIC", message: { content: "# 부분 결과" } },
          ],
        }),
    );
    expect(result).toMatchObject({
      markdown: "# 부분 결과",
      completionState: "incomplete",
      finishReason: "unknown",
    });
  });

  it("reports malformed JSON from a successful provider response", async () => {
    const fetcher = vi.fn<MockFetch>(
      async () =>
        new Response("not-json", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );

    await expect(
      requestLlmMarkdown(
        {
          provider: "openrouter",
          apiKey: "sk-or-v1-test",
          model: "provider/model",
          userPrompt: "테스트 글",
          authoringPrompt: "가이드",
        },
        fetcher,
      ),
    ).rejects.toThrow("LLM 응답이 올바른 JSON 형식이 아닙니다.");
  });

  it("blocks provider-native remote calls that require OpenRouter or a proxy", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        choices: [{ message: { content: "# 직접 호출 글" } }],
      }),
    );

    await expect(
      requestLlmMarkdown(
        {
          provider: "openai",
          apiKey: "sk-test",
          model: "gpt-5.5",
          userPrompt: "테스트 글",
          authoringPrompt: "가이드",
        },
        fetcher,
      ),
    ).rejects.toThrow("OpenAI 직접 호출은 이 정적 페이지에서 지원하지 않습니다.");

    await expect(
      requestLlmMarkdown(
        {
          provider: "opencode-go",
          apiKey: "opencode_go-test",
          model: "kimi-k2.6",
          userPrompt: "테스트 글",
          authoringPrompt: "가이드",
        },
        fetcher,
      ),
    ).rejects.toThrow("OpenCode Go 직접 호출은 이 정적 페이지에서 지원하지 않습니다.");

    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    "umans",
    "anthropic",
    "gemini",
    "deepseek",
    "mistral",
    "groq",
    "cerebras",
    "xai",
    "perplexity",
  ] as const)("does not fetch for %s native calls from the static app", async (provider) => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        choices: [{ message: { content: "# 직접 호출 글" } }],
      }),
    );

    await expect(
      requestLlmMarkdown(
        {
          provider,
          apiKey: "provider-test-key",
          model: "provider-model",
          userPrompt: "테스트 글",
          authoringPrompt: "가이드",
        },
        fetcher,
      ),
    ).rejects.toThrow("직접 호출은 이 정적 페이지에서 지원하지 않습니다.");

    expect(fetcher).not.toHaveBeenCalled();
  });

  it("loads OpenRouter models with the user key when provided", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        data: [
          {
            id: "openai/gpt-4.1-mini",
            name: "GPT-4.1 Mini",
            context_length: 1047576,
            supported_parameters: ["max_tokens", "max_completion_tokens"],
            architecture: {
              input_modalities: ["text"],
              output_modalities: ["text"],
            },
          },
          {
            id: "google/imagen",
            name: "Imagen",
            architecture: {
              input_modalities: ["text"],
              output_modalities: ["image"],
            },
          },
        ],
      }),
    );

    await expect(requestOpenRouterModels("sk-or-v1-test", {}, fetcher)).resolves.toEqual([
      {
        id: "openai/gpt-4.1-mini",
        name: "GPT-4.1 Mini",
        contextLength: 1047576,
        maxTokenField: "max_completion_tokens",
      },
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining("https://openrouter.ai/api/v1/models/user?"),
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer sk-or-v1-test" },
      }),
    );
  });

  it("loads public OpenRouter models without a key", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        data: [{ id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet" }],
      }),
    );

    await expect(requestOpenRouterModels("", {}, fetcher)).resolves.toEqual([
      {
        id: "anthropic/claude-sonnet-4.5",
        name: "Claude Sonnet",
        contextLength: undefined,
      },
    ]);
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining("https://openrouter.ai/api/v1/models?"),
      {
        method: "GET",
        headers: undefined,
      },
    );
  });

  it("asks OpenRouter for top-weekly ordering", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        data: [{ id: "openai/gpt-4.1", name: "GPT-4.1" }],
      }),
    );

    await requestOpenRouterModels("", {}, fetcher);

    const url = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(url.searchParams.get("sort")).toBe("top-weekly");
    expect(url.searchParams.get("output_modalities")).toBe("text");
  });

  it("keeps active chat models and filters scheduled retirements and batch variants before limiting", async () => {
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        data: [
          { id: "provider/ending", expiration_date: "2026-12-11" },
          { id: "openai/gpt-6.2-sol:batch" },
          { id: "provider/no-text", architecture: { output_modalities: ["image"] } },
          { id: "google/gemini-4-neon", expiration_date: null },
          { id: "provider/economy:free" },
          { id: "anthropic/claude-sonnet-5.5" },
        ],
      }),
    );
    const models = await requestOpenRouterModels("", { limit: 2 }, fetcher);
    expect(models.map(({ id }) => id)).toEqual(["google/gemini-4-neon", "provider/economy:free"]);
  });

  it("limits OpenRouter top-weekly models after text filtering while preserving server order", async () => {
    const textModels = Array.from({ length: openRouterTopWeeklyModelLimit + 2 }, (_, index) => ({
      id: `provider/model-${index + 1}`,
      name: `Model ${index + 1}`,
      architecture: {
        input_modalities: ["text"],
        output_modalities: ["text"],
      },
    }));
    const fetcher = vi.fn<MockFetch>(async () =>
      jsonResponse({
        data: [
          {
            id: "image/provider-model",
            name: "Image Model",
            architecture: {
              input_modalities: ["text"],
              output_modalities: ["image"],
            },
          },
          ...textModels,
        ],
      }),
    );

    const models = await requestOpenRouterModels(
      "",
      {
        limit: openRouterTopWeeklyModelLimit,
      },
      fetcher,
    );

    expect(models).toHaveLength(openRouterTopWeeklyModelLimit);
    expect(models.slice(0, 3)).toEqual([
      {
        id: "provider/model-1",
        name: "Model 1",
        contextLength: undefined,
      },
      {
        id: "provider/model-2",
        name: "Model 2",
        contextLength: undefined,
      },
      {
        id: "provider/model-3",
        name: "Model 3",
        contextLength: undefined,
      },
    ]);
    expect(models.at(-1)?.id).toBe(`provider/model-${openRouterTopWeeklyModelLimit}`);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
