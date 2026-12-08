import { expect, test, type Page } from "@playwright/test";
import { readActiveDraft, readWorkspaceRecord } from "../fixtures/draft-browser";
import { reviewAndReplaceMarkdown, reviewMarkdown } from "../fixtures/markdown-browser";

async function openTool(page: Page, name: string) {
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

async function ready(page: Page) {
  await page.goto("./");
  const editor = page.locator(".article-editor");
  await expect(editor).toContainText("DC-CODE-PASTE");
  return editor;
}

test("reviews line diagnostics without changing the editor and replaces with one undo", async ({
  page,
}) => {
  const editor = await ready(page);
  const initial = await editor.textContent();
  await openTool(page, "Markdown");
  const source = page.getByLabel("Markdown 원문", { exact: true });
  await source.fill("# 가져올 글\n\n```unrecognized\nprint()\n```\n\n:::tip\n닫힐 내용");
  await reviewMarkdown(page);
  const diagnostics = page.getByRole("list", { name: "Markdown 진단" });
  await expect(diagnostics.getByRole("button", { name: "3행", exact: true })).toBeVisible();
  await expect(diagnostics).toContainText("닫히지 않은 :::");
  await expect(page.getByRole("button", { name: "현재 글 교체" })).toHaveCount(0);
  await diagnostics.getByRole("button", { name: "7행", exact: true }).click();
  expect(
    await source.evaluate((input: HTMLTextAreaElement) =>
      input.value.slice(input.selectionStart, input.selectionEnd),
    ),
  ).toBe(":::tip");

  await source.fill(`${await source.inputValue()}\n:::`);
  await reviewMarkdown(page);
  const preview = page.getByRole("region", { name: "가져올 문서 미리보기" });
  await expect(preview).toContainText("닫힐 내용");
  await expect(preview.locator("pre")).toHaveText("print()");
  expect(await editor.textContent()).toBe(initial);
  await source.fill("# 검토 후 수정한 글");
  await expect(page.getByRole("button", { name: "현재 글 교체" })).toHaveCount(0);
  await reviewAndReplaceMarkdown(page);
  await expect(editor).toContainText("검토 후 수정한 글");
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect.poll(() => editor.textContent()).toBe(initial);
});

test("appends from preview as one undo event and keeps new drafts independent", async ({
  page,
}) => {
  const editor = await ready(page);
  const oldText = await editor.textContent();
  const oldSnapshot = await readActiveDraft(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  await openTool(page, "Markdown");
  await page
    .getByLabel("Markdown 원문")
    .fill("## 추가 제목\n\n마지막으로 붙인 문단\n\n```browniec\nsay();\n```");
  await reviewMarkdown(page);
  await page.getByRole("button", { name: "끝에 추가", exact: true }).click();
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("추가 제목");
  await expect(editor).toContainText("마지막으로 붙인 문단");
  expect((await editor.textContent())?.startsWith(oldText!)).toBe(true);
  await expect
    .poll(async () => JSON.stringify((await readActiveDraft(page))?.document))
    .toContain("browniec");
  expect((await readActiveDraft(page))?.preferences).toEqual(oldSnapshot?.preferences);
  await page.getByRole("button", { name: "실행 취소", exact: true }).click();
  await expect.poll(() => editor.textContent()).toBe(oldText);
  await page.getByRole("button", { name: "다시 실행", exact: true }).click();
  await expect(editor).toContainText("마지막으로 붙인 문단");

  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill("# 새 초안으로 보낸 글");
  await reviewMarkdown(page);
  await page.getByRole("button", { name: "새 초안으로 열기", exact: true }).click();
  await expect(editor).toContainText("새 초안으로 보낸 글");
  await expect(editor).not.toContainText("마지막으로 붙인 문단");
  await expect(page.getByRole("button", { name: "실행 취소", exact: true })).toBeDisabled();
  const original = await readWorkspaceRecord(page, "content", "initial");
  expect(JSON.stringify(original)).toContain("마지막으로 붙인 문단");
  await page.reload();
  await expect(editor).toContainText("새 초안으로 보낸 글");
});

test("keeps the document and reviewed source open if the new draft transaction fails", async ({
  page,
}) => {
  const editor = await ready(page);
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value, key) {
      if (this.name === "drafts") throw new DOMException("Test quota", "QuotaExceededError");
      return add.call(this, value, key);
    };
    window.addEventListener(
      "restore-draft-storage",
      () => {
        IDBObjectStore.prototype.add = add;
      },
      { once: true },
    );
  });
  await openTool(page, "Markdown");
  await page.getByLabel("Markdown 원문").fill("# 따로 보관할 원고");
  await reviewMarkdown(page);
  const create = page.getByRole("button", { name: "새 초안으로 열기", exact: true });
  await create.click();
  await expect(page.getByRole("alert")).toContainText("열려 있는 글은 그대로 유지됩니다");
  await expect(editor).toContainText("DC-CODE-PASTE");
  await expect(page.getByLabel("Markdown 원문")).toHaveValue("# 따로 보관할 원고");
  expect(await readWorkspaceRecord(page, "drafts")).toHaveLength(1);
  await page.evaluate(() => window.dispatchEvent(new Event("restore-draft-storage")));
  await create.click();
  await expect(editor).toContainText("따로 보관할 원고");
});

test("opens review and publication tools on mobile and restores their entry points", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { write: async () => {} } });
  });
  await ready(page);
  const canvas = page.locator(".canvas-view:not([hidden]) .canvas-scroll");
  const position = await canvas.evaluate((element) => {
    element.scrollTop = 250;
    return element.scrollTop;
  });
  await openTool(page, "글 검토");
  await expect(page.getByRole("tab", { name: "검토", exact: true })).toBeFocused();
  await expect(page.getByRole("region", { name: "이 글의 자료", exact: true })).toBeVisible();
  await page.getByText("이 글의 문장 관계", { exact: true }).click();
  await expect(
    page.getByRole("region", { name: "이 글의 문장 관계 목록", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "더보기 메뉴", exact: true })).toBeFocused();
  expect(Math.abs((await canvas.evaluate((element) => element.scrollTop)) - position)).toBeLessThan(
    8,
  );
  await openTool(page, "글 검토");
  await page.getByRole("button", { name: "읽기 메모 보기", exact: true }).click();
  await expect(page.getByRole("region", { name: "멈춘 자리 모아보기", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "읽어보기 끝내기", exact: true }).click();
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const compare = page.getByRole("button", { name: "붙여넣기 비교", exact: true });
  await expect(compare).toBeDisabled();
  await page.getByRole("button", { name: "디씨 복사", exact: true }).click();
  await compare.click();
  const dialog = page.getByRole("dialog", { name: "마지막 복사 결과", exact: true });
  await expect(
    dialog.getByRole("tab", { name: "붙여넣은 결과와 비교", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await dialog.getByRole("button", { name: "복사 결과 닫기", exact: true }).click();
  await expect(compare).toBeFocused();
});
