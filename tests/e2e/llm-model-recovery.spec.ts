import { expect, test } from "@playwright/test";

for (const mobile of [false, true]) {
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
}
