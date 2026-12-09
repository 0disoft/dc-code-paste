import { expect, test } from "@playwright/test";

test("filters OpenRouter models by catalog author without changing the request model", async ({
  page,
}) => {
  const data = [
    { id: "openai/gpt-test", name: "OpenAI: Shared Model" },
    { id: "anthropic/claude-test", name: "Anthropic: Shared Model" },
    { id: "google/gemini-test", name: "Google: Shared Model" },
    ...Array.from({ length: 77 }, (_, index) => ({
      id: `openai/ranked-${index}`,
      name: "OpenAI: Ranked Model",
    })),
    { id: "new-maker/additional", name: "New Maker: Additional Model" },
  ];
  let catalogRequests = 0;
  await page.route("https://openrouter.ai/api/v1/models**", (route) => {
    catalogRequests += 1;
    return route.fulfill({ json: { data } });
  });
  await page.route("https://openrouter.ai/api/v1/chat/completions", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ model: "manual/my-model" });
    return route.fulfill({
      json: { choices: [{ finish_reason: "stop", message: { content: "# MANUAL_MODEL" } }] },
    });
  });
  await page.goto("./");
  await expect(page.locator(".editor-surface:not([inert]) .article-editor")).toBeVisible();
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();

  const panel = page.getByRole("region", { name: "AI 글 작성" });
  const apiKey = panel.getByLabel("OpenRouter API 키", { exact: true });
  await expect(apiKey).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "제공자" })).toHaveCount(0);
  await expect(panel.getByText("주간 인기 80개", { exact: true })).toBeVisible();
  const author = panel.getByRole("combobox", { name: "모델 제작사", exact: true });
  await expect(author.getByRole("option")).toHaveText([
    "모든 제작사",
    "Anthropic (Claude)",
    "Google (Gemini)",
    "OpenAI",
  ]);

  const model = panel.getByRole("combobox", { name: "모델", exact: true });
  const options = panel.getByRole("listbox", { name: "모델 추천" }).getByRole("option");
  await model.fill("shared");
  await expect(options).toHaveCount(3);
  await author.selectOption("anthropic");
  await expect(model).toHaveValue("shared");
  await expect(options).toHaveAccessibleName("anthropic/claude-test Anthropic: Shared Model");
  await model.press("ArrowDown");
  await model.press("Enter");
  await expect(model).toHaveValue("anthropic/claude-test");
  await expect(options).toHaveCount(0);
  expect(catalogRequests).toBe(1);

  await model.clear();
  const weekly = panel.getByRole("checkbox", { name: "주간 인기 80", exact: true });
  await weekly.uncheck();
  await expect(author.getByRole("option", { name: "New Maker" })).toHaveCount(1);
  await author.selectOption("new-maker");
  await expect(options).toHaveAccessibleName("new-maker/additional New Maker: Additional Model");
  await weekly.check();
  await expect(author).toHaveValue("");
  await expect(author.getByRole("option", { name: "New Maker" })).toHaveCount(0);

  await author.selectOption("google");
  await apiKey.fill("mock-key");
  await model.fill("manual/my-model");
  await expect(panel.getByText(/검색과 일치하는 추천 모델이 없습니다/)).toBeVisible();
  await panel.getByRole("textbox", { name: "요청", exact: true }).fill("글을 작성해줘");
  await panel.getByRole("button", { name: "AI 글 생성하기", exact: true }).click();
  await expect(page.getByLabel("Markdown 원문")).toHaveValue("# MANUAL_MODEL");
});

for (const mobile of [false, true]) {
  test(`shows long model names without clipping on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1400, height: 900 });
    const id = "test/long-model-identifier-with-several-components-and-a-version-identifier";
    const name = "Test Model with a Long Display Name and a Detailed Version Identifier";
    await page.route("https://openrouter.ai/api/v1/models**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ data: [{ id, name }] }),
      }),
    );
    await page.goto("./");
    await expect(page.locator(".editor-surface:not([inert]) .article-editor")).toBeVisible();
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();
    const modelInput = page.getByRole("combobox", { name: "모델", exact: true });
    await modelInput.fill("long-model");
    const suggestions = page.getByRole("listbox", { name: "모델 추천" });
    const option = suggestions.getByRole("option", { name: `${id} ${name}`, exact: true });
    await expect(option).toBeVisible();

    const panelBounds = (await page.getByRole("region", { name: "AI 글 작성" }).boundingBox())!;
    const listBounds = (await suggestions.boundingBox())!;
    const inputBounds = (await modelInput.boundingBox())!;
    if (!mobile) expect(listBounds.width).toBeGreaterThan(inputBounds.width);
    expect(listBounds.x).toBeGreaterThanOrEqual(panelBounds.x);
    expect(listBounds.x + listBounds.width).toBeLessThanOrEqual(panelBounds.x + panelBounds.width);
    for (const text of [id, name]) {
      const label = option.getByText(text, { exact: true });
      await expect(label).toHaveCSS("white-space", "normal");
      expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    }

    await option.click();
    await expect(modelInput).toHaveValue(id);
  });

  test(`recovers a stalled model lookup without replacing writing on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1400, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let finishFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    let calls = 0;
    await page.route("https://openrouter.ai/api/v1/models**", async (route) => {
      const first = ++calls === 1;
      if (first) await firstGate;
      await route
        .fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            data: [
              {
                id: first ? "obsolete/model" : "recovered/model",
                name: first ? "Obsolete Model" : "Recovered Model",
              },
            ],
          }),
        })
        .catch(() => undefined);
    });
    try {
      await page.goto("./");
      const editor = page.locator(".article-editor");
      await expect(editor).toBeVisible();
      await expect(page.getByRole("group", { name: "글쓰기 편집기", exact: true })).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await editor.locator("p").first().click();
      await page.keyboard.press("End");
      await page.keyboard.insertText("MODEL_LOOKUP_KEEP_EDITOR");
      await expect(editor).toContainText("MODEL_LOOKUP_KEEP_EDITOR");
      const original = await editor.textContent();
      await page.clock.install();
      await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
      await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();
      const reload = page.getByRole("button", { name: "모델 목록 새로고침", exact: true });
      await expect(reload).toBeDisabled();
      await expect.poll(() => calls).toBe(1);
      await page
        .getByRole("textbox", { name: "요청", exact: true })
        .fill("MODEL_LOOKUP_KEEP_REQUEST");
      await page.clock.fastForward(15_001);
      await expect(
        page.getByText("모델 목록 요청 시간이 초과됐습니다. 다시 불러와 주세요.", { exact: true }),
      ).toBeVisible();
      const modelInput = page.getByRole("combobox", { name: "모델", exact: true });
      await modelInput.click();
      await expect(
        page.getByRole("option", { name: "openai/gpt-6.2-sol", exact: true }),
      ).toBeVisible();
      await modelInput.press("Escape");
      await expect(reload).toBeEnabled();
      await expect(editor).toHaveText(original!);
      await expect(page.getByRole("textbox", { name: "요청", exact: true })).toHaveValue(
        "MODEL_LOOKUP_KEEP_REQUEST",
      );
      await page.screenshot({ path: test.info().outputPath("lookup-timeout.png"), fullPage: true });
      await reload.click();
      await expect.poll(() => calls).toBe(2);
      await expect(reload).toBeEnabled();
      await expect(page.getByText("주간 인기 1개", { exact: true })).toBeVisible();
      finishFirst();
      await page.getByRole("combobox", { name: "모델", exact: true }).fill("recovered");
      await expect(page.getByText("Recovered Model", { exact: true })).toBeVisible();
      await expect(page.getByText("Obsolete Model", { exact: true })).toHaveCount(0);
      await expect(editor).toHaveText(original!);
      await page.screenshot({
        path: test.info().outputPath("lookup-recovered.png"),
        fullPage: true,
      });
      expect(errors).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    } finally {
      finishFirst();
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  test(`keeps provider errors private and preserves retry inputs on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1400, height: 900 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("https://openrouter.ai/api/v1/models**", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ data: [] }),
      }),
    );
    let requests = 0;
    await page.route("https://openrouter.ai/api/v1/chat/completions", (route) => {
      requests += 1;
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({
        model: "anthropic/claude-sonnet-5.5",
        max_completion_tokens: 4500,
      });
      expect(body).not.toHaveProperty("temperature");
      return route.fulfill({
        status: requests === 1 ? 502 : 200,
        contentType: "application/json",
        body: JSON.stringify(
          requests === 1
            ? { error: { message: "REMOTE_ERROR_NOT_FOR_DISPLAY mock-key-not-real" } }
            : {
                choices: [
                  { finish_reason: "stop", message: { content: "# EXPLICIT_RETRY_RESULT" } },
                ],
              },
        ),
      });
    });
    await page.goto("./");
    const editor = page.locator(".article-editor");
    await expect(page.getByRole("group", { name: "글쓰기 편집기", exact: true })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const original = await editor.textContent();
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();
    await page.getByLabel("API 키").fill("mock-key-not-real");
    const model = page.getByRole("combobox", { name: "모델", exact: true });
    await model.fill("sonnet 5.5");
    await page.getByRole("option", { name: "anthropic/claude-sonnet-5.5", exact: true }).click();
    await expect(model).toHaveValue("anthropic/claude-sonnet-5.5");
    const prompt = page.getByRole("textbox", { name: "요청", exact: true });
    await prompt.fill("KEEP_REQUEST_AFTER_FAILURE");
    const generate = page.getByRole("button", { name: "AI 글 생성하기", exact: true });
    await generate.click();
    await expect(
      page.getByText(
        "LLM 요청 실패 (502): 제공자 응답에 문제가 있습니다. 잠시 후 다시 시도해 주세요.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("REMOTE_ERROR_NOT_FOR_DISPLAY");
    await expect(generate).toBeEnabled();
    await expect(prompt).toHaveValue("KEEP_REQUEST_AFTER_FAILURE");
    await expect(page.getByLabel("API 키")).toHaveValue("mock-key-not-real");
    await expect(editor).toHaveText(original!);
    expect(requests).toBe(1);
    await page.screenshot({ path: test.info().outputPath("provider-error.png"), fullPage: true });
    await generate.click();
    await expect(page.getByLabel("Markdown 원문")).toHaveValue("# EXPLICIT_RETRY_RESULT");
    await expect(editor).toHaveText(original!);
    expect(requests).toBe(2);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored).not.toContain("mock-key-not-real");
    expect(stored).not.toContain("REMOTE_ERROR_NOT_FOR_DISPLAY");
    expect(stored).not.toContain("KEEP_REQUEST_AFTER_FAILURE");
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("cancels a stalled generation request and lets the writer retry", async ({ page }) => {
  const endpoint = "https://openrouter.ai/api/v1/chat/completions";
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let requests = 0;
  let cancelledRequests = 0;
  page.on("requestfailed", (request) => {
    if (request.url() === endpoint) cancelledRequests += 1;
  });
  await page.route("https://openrouter.ai/api/v1/models**", (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route(endpoint, async (route) => {
    const first = ++requests === 1;
    if (first) await firstResponse;
    const response = route.fulfill({
      json: {
        choices: [
          { finish_reason: "stop", message: { content: first ? "# 늦은 응답" : "# 재시도 결과" } },
        ],
      },
    });
    if (first) await response.catch(() => undefined);
    else await response;
  });

  try {
    await page.goto("./");
    await expect(page.getByRole("group", { name: "글쓰기 편집기", exact: true })).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const editor = page.locator(".article-editor");
    const original = await editor.textContent();
    await page.clock.install();
    await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
    await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();
    await page.getByLabel("API 키").fill("mock-key-not-real");
    await page.getByRole("combobox", { name: "모델", exact: true }).fill("test/model");
    const prompt = page.getByRole("textbox", { name: "요청", exact: true });
    await prompt.fill("초안을 작성해줘");
    const generate = page.getByRole("button", { name: "AI 글 생성하기", exact: true });
    await generate.click();
    await expect.poll(() => requests).toBe(1);
    await expect(generate).toHaveAttribute("aria-busy", "true");

    await page.clock.fastForward(90_001);
    await expect(
      page.getByText("요청 시간이 초과됐습니다. 다시 시도해 주세요.", { exact: true }),
    ).toBeVisible();
    await expect.poll(() => cancelledRequests).toBe(1);
    await expect(generate).toBeEnabled();
    await expect(prompt).toHaveValue("초안을 작성해줘");
    await expect.poll(() => editor.textContent()).toBe(original);

    await generate.click();
    await expect(page.getByLabel("Markdown 원문")).toHaveValue("# 재시도 결과");
    await expect.poll(() => editor.textContent()).toBe(original);
    expect(requests).toBe(2);
  } finally {
    releaseFirst();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("uses the token limit field advertised by the OpenRouter catalog", async ({ page }) => {
  await page.route("https://openrouter.ai/api/v1/models**", (route) =>
    route.fulfill({
      json: {
        data: [
          { id: "provider/scheduled", expiration_date: "2026-12-31" },
          { id: "provider/new-model:batch" },
          {
            id: "provider/new-model",
            supported_parameters: ["max_tokens", "max_completion_tokens"],
          },
        ],
      },
    }),
  );
  await page.route("https://openrouter.ai/api/v1/chat/completions", (route) => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ model: "provider/new-model", max_completion_tokens: 4500 });
    expect(body).not.toHaveProperty("max_tokens");
    return route.fulfill({
      json: {
        choices: [
          { finish_reason: "stop", message: { content: "~~~~markdown\n# CATALOG_REQUEST\n~~~~" } },
        ],
      },
    });
  });
  await page.goto("./");
  await expect(page.locator(".article-editor")).toBeVisible();
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "AI 작성", exact: true }).click();
  await page.getByLabel("API 키").fill("mock-key");
  await page.getByRole("combobox", { name: "모델", exact: true }).click();
  const list = page.getByRole("listbox", { name: "모델 추천", exact: true });
  await expect(list.getByRole("option")).toHaveCount(1);
  await list.getByRole("option", { name: "provider/new-model", exact: true }).click();
  await page.getByRole("textbox", { name: "요청", exact: true }).fill("모델로 글을 써줘");
  await page.getByRole("button", { name: "AI 글 생성하기", exact: true }).click();
  await expect(page.getByLabel("Markdown 원문")).toHaveValue("# CATALOG_REQUEST");
});
