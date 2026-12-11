import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";
import { expect, test } from "@playwright/test";
import { openReadyEditor } from "../fixtures/editor-browser.ts";
import { readWorkspaceRecord } from "../fixtures/draft-browser.ts";

for (const width of [390, 768, 1280]) {
  test(`starts writing or importing directly at ${width}px and saves the previous draft`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const editor = await openReadyEditor(page);
    const actions = page.getByRole("group", { name: "글 시작", exact: true });
    const importButton = actions.getByRole("button", { name: "Markdown 가져오기", exact: true });
    const newArticle = actions.getByRole("button", { name: "새 글", exact: true });
    await expect(actions).toBeInViewport();
    await expect(page.getByRole("button", { name: "디씨 복사", exact: true })).toBeInViewport({
      ratio: 1,
    });
    const drawer = page.getByRole("complementary", { name: "블록 삽입", exact: true });
    if (width === 768) {
      await page.getByRole("button", { name: "블록 삽입 패널", exact: true }).click();
      await expect(drawer).toBeVisible();
    }
    await importButton.press("Enter");
    const source = page.getByLabel("Markdown 원문");
    await expect(source).toBeFocused();
    if (width === 768) await expect(drawer).toBeHidden();
    await source.fill("# 아직 적용하지 않은 원문");
    await source.press("Escape");
    await expect(source).toBeHidden();
    await expect(importButton).toBeFocused();
    await importButton.click();
    await expect(source).toHaveValue("# 아직 적용하지 않은 원문");
    await page.getByRole("button", { name: "Markdown 닫기", exact: true }).click();
    await expect(importButton).toBeFocused();

    const more = page.getByRole("button", { name: "더보기 메뉴", exact: true });
    await more.press("Enter");
    await page.getByRole("menuitem", { name: "Markdown", exact: true }).press("Enter");
    await expect(source).toBeFocused();
    await source.press("Escape");
    await expect(more).toBeFocused();

    const previousId = await page.evaluate(() =>
      sessionStorage.getItem("dc-code-paste:active-draft"),
    );
    expect(previousId).toBeTruthy();
    const previousHeading = await editor.locator("h1").first().innerText();
    await editor.locator("p").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("전환 직전 편집");
    await expect(editor).toContainText("전환 직전 편집");
    await newArticle.click();
    await expect(editor).toHaveText("");
    await expect(editor).toBeFocused();
    expect(
      await page.evaluate(() => sessionStorage.getItem("dc-code-paste:active-draft")),
    ).not.toBe(previousId);
    const previous = await readWorkspaceRecord(page, "content", previousId!);
    expect(JSON.stringify(previous)).toContain("전환 직전 편집");
    expect(previous).toMatchObject({ markdownDraft: "# 아직 적용하지 않은 원문" });

    await more.click();
    await page.getByRole("menuitem", { name: "저장함", exact: true }).click();
    await page
      .getByRole("region", { name: "내 글" })
      .getByText(previousHeading, { exact: true })
      .click();
    await expect(editor).toContainText("전환 직전 편집");
    await page.reload();
    await expect(editor).toContainText("전환 직전 편집");
  });
}

test("finds text at the end of a long block", async ({ page }) => {
  await page.setViewportSize({ width: 1487, height: 900 });
  await page.goto("./");
  await expect(page.locator(".article-editor")).toContainText("DC-CODE-PASTE");
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  await page
    .getByLabel("Markdown 원문")
    .fill(`# 검색 확인\n\n${"긴 본문 ".repeat(30)}끝부분 검색어`);
  await reviewAndReplaceMarkdown(page);
  await page.getByRole("tab", { name: "글 구성", exact: true }).click();
  await page.getByRole("searchbox", { name: "글 구성 검색" }).fill("끝부분 검색어");
  const result = page.getByRole("navigation", { name: "글 구성", exact: true }).getByRole("button");
  await expect(result).toHaveCount(1);
  await result.click();
  await expect(page.locator(".article-editor .dc-selected-block")).toContainText("끝부분 검색어");
});

for (const mobile of [false, true]) {
  test(`finds blocks and navigates from preview on ${mobile ? "mobile" : "desktop"}`, async ({
    page,
  }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1487, height: 900 });
    await page.goto("./");
    const editor = page.locator(".article-editor");
    await expect(editor).toContainText("DC-CODE-PASTE");
    const before = (await editor.innerText()).trim();
    if (mobile) await page.getByRole("button", { name: "블록 삽입 패널", exact: true }).click();
    const search = page.getByRole("searchbox", { name: "삽입 블록 검색" });
    await search.fill("강조");
    await expect(page.getByRole("button", { name: "강조 상자 삽입", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "코드 삽입", exact: true })).not.toBeVisible();
    await search.fill("없는 블록 이름");
    await expect(
      page.getByRole("status").filter({ hasText: "일치하는 블록이 없습니다" }),
    ).toBeVisible();
    await search.fill("");
    if (mobile) await search.press("Escape");
    await page.getByRole("button", { name: "미리보기", exact: true }).click();
    if (mobile) await page.getByRole("button", { name: "블록 삽입 패널", exact: true }).click();
    await page.getByRole("tab", { name: "글 구성", exact: true }).click();
    const outlineSearch = page.getByRole("searchbox", { name: "글 구성 검색" });
    await outlineSearch.fill("요약");
    const item = page
      .getByRole("navigation", { name: "글 구성", exact: true })
      .getByRole("button")
      .first();
    await expect(item).toContainText("요약 블록");
    await item.click();
    await expect(editor).toBeVisible();
    await expect(editor.locator(".dc-selected-block")).toHaveClass(/dc-summary-box/);
    await expect(editor).toBeFocused();
    expect((await editor.innerText()).trim()).toBe(before);
    if (!mobile) {
      await expect(page.getByLabel("요약 블록 제목", { exact: true })).toHaveValue(
        (await editor.locator(".dc-selected-block").getAttribute("data-label")) ?? "",
      );
    }
    if (mobile) {
      await expect(
        page.getByRole("button", { name: "블록 삽입 패널", exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await page.getByRole("button", { name: "블록 삽입 패널", exact: true }).click();
    }
    await outlineSearch.fill("");
    const last = page
      .getByRole("navigation", { name: "글 구성", exact: true })
      .getByRole("button")
      .filter({ hasText: "코드블록" })
      .last();
    const text = await last.locator(".outline-text").innerText();
    await last.click();
    await expect(editor.locator(".dc-selected-block")).toContainText(text.replace(/…$/, ""));
    await expect(editor.locator(".dc-selected-block")).toBeInViewport();
    await expect(page.getByRole("button", { name: "실행 취소", exact: true })).toBeDisabled();
  });
}
