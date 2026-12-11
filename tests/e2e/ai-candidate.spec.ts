import { expect, test, type Page } from "@playwright/test";
import { readActiveDraft, readWorkspaceRaw, readWorkspaceRecord } from "../fixtures/draft-browser";
import { openReadyEditor } from "../fixtures/editor-browser";

const original = "# MANUAL_DRAFT\n\n기존 미적용 원고";
const generated = "# GENERATED_CANDIDATE\n\n생성 결과";
const endpoint = "https://openrouter.ai/api/v1/chat/completions";

async function openTool(page: Page, name: string) {
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function writeAndGenerate(page: Page) {
  await openReadyEditor(page);
  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문", { exact: true }).fill(original);
  await openTool(page, "AI 작성");
  await page.getByLabel("API 키").fill("test-key-for-candidate");
  await page.getByRole("combobox", { name: "모델", exact: true }).fill("test/candidate-model");
  await page.getByRole("textbox", { name: "요청", exact: true }).fill("test prompt for candidate");
  const generate = page.getByRole("button", { name: "AI 글 생성하기", exact: true });
  await generate.click();
  return generate;
}

for (const mode of ["new", "replace"] as const) {
  test(`keeps AI and manual Markdown distinct while choosing ${mode} review`, async ({ page }) => {
    const reply = (content: string) => ({
      choices: [{ finish_reason: "stop", message: { content } }],
    });
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route("https://openrouter.ai/api/v1/models**", (route) =>
      route.fulfill({ json: { data: [] } }),
    );
    await page.route(endpoint, async (route) => {
      if (++requests === 1 && mode === "new") {
        await stalled;
        await route.fulfill({ json: reply("# OBSOLETE_AFTER_STOP") }).catch(() => undefined);
      } else {
        await route.fulfill({ json: reply(generated) });
      }
    });

    try {
      const generate = await writeAndGenerate(page);
      if (mode === "new") {
        await expect.poll(() => requests).toBe(1);
        await page.getByRole("button", { name: "생성 중단", exact: true }).click();
        await expect(page.getByText("생성을 중단했습니다.", { exact: true })).toBeVisible();
        await expect(generate).toBeEnabled();
        await generate.click();
        release();
      }

      const review = page.getByRole("region", { name: "AI 원고 비교", exact: true });
      await expect(review.getByRole("textbox", { name: "AI 원고 후보 원문" })).toHaveValue(
        generated,
      );
      await expect(review.getByRole("textbox", { name: "미적용 Markdown 원문" })).toHaveValue(
        original,
      );
      await expect
        .poll(() => readActiveDraft(page))
        .toMatchObject({ markdownDraft: original, aiCandidate: generated });
      const raw = await readWorkspaceRaw(page, "content");
      expect(raw).not.toMatch(
        /test-key-for-candidate|test\/candidate-model|test prompt for candidate|OBSOLETE_AFTER_STOP/,
      );
      const originalId = await page.evaluate(() =>
        sessionStorage.getItem("dc-code-paste:active-draft"),
      );

      if (mode === "new") await openReadyEditor(page);
      await openTool(page, "Markdown");
      await expect(page.getByLabel("Markdown 원문", { exact: true })).toHaveValue(original);
      await review
        .getByRole("button", {
          name: mode === "new" ? "새 초안으로 열기" : "기존 원고 대신 검토",
          exact: true,
        })
        .click();
      await expect(page.getByLabel("Markdown 원문", { exact: true })).toHaveValue(generated);
      await expect(page.getByRole("region", { name: "가져올 문서 미리보기" })).toContainText(
        "생성 결과",
      );
      await expect(page.locator(".article-editor")).not.toContainText("GENERATED_CANDIDATE");

      if (mode === "new") {
        expect(
          await page.evaluate(() => sessionStorage.getItem("dc-code-paste:active-draft")),
        ).not.toBe(originalId);
        expect(await readWorkspaceRecord(page, "content", originalId!)).toMatchObject({
          markdownDraft: original,
          aiCandidate: generated,
        });
      } else {
        expect(
          await page.evaluate(() => sessionStorage.getItem("dc-code-paste:active-draft")),
        ).toBe(originalId);
        expect(await readWorkspaceRaw(page, "history")).toContain("MANUAL_DRAFT");
        await expect.poll(async () => (await readActiveDraft(page))?.markdownDraft).toBe(generated);
        expect((await readActiveDraft(page))?.aiCandidate).toBeUndefined();
      }
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}
