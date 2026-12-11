import { expect, test } from "@playwright/test";
import { reviewAndReplaceMarkdown } from "../fixtures/markdown-browser";

test("models a public PC and mobile post in isolation without changing exported HTML", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.locator(".article-editor")).toContainText("DC-CODE-PASTE");
  await page.getByRole("button", { name: "더보기 메뉴", exact: true }).click();
  await page.getByRole("menuitem", { name: "Markdown", exact: true }).click();
  const wideRow = Array.from({ length: 50 }, () => "값").join(" | ");
  const divider = Array.from({ length: 51 }, () => "---").join(" | ");
  await page
    .getByRole("textbox", { name: "Markdown 원문", exact: true })
    .fill(
      [
        "# 게시 화면 검사",
        "",
        `| 머리글 | ${wideRow} |`,
        `| ${divider} |`,
        `| 표 본문 | ${wideRow} |`,
        "",
        "```js title=sample.js",
        "const value = 42;",
        "```",
      ].join("\n"),
    );
  await reviewAndReplaceMarkdown(page);
  await page.getByRole("button", { name: "미리보기", exact: true }).click();
  const canvas = page.locator(".canvas-view:not([hidden])");
  await canvas.getByRole("button", { name: "HTML", exact: true }).click();
  const source = canvas.getByRole("textbox", { name: "복사용 HTML 원문", exact: true });
  await expect(source).toHaveValue(/게시 화면 검사/);
  const original = await source.inputValue();

  await canvas.getByRole("button", { name: "게시 화면", exact: true }).click();
  const model = canvas.getByRole("region", { name: "DC 게시 화면 점검" });
  const frame = model.locator("iframe");
  const article = frame.contentFrame().getByRole("article", { name: "게시 본문" });
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  await expect(frame).toHaveAttribute("width", "900");
  await expect(article).toHaveCSS("filter", "none");
  await expect(article).toContainText("머리글");
  await expect(article.locator("[data-dc-code]")).toContainText("const ");
  const checks = model.getByRole("list", { name: "게시 화면 점검 결과" });
  await expect(checks).toContainText("글자 대비 최소");
  await expect(checks).toContainText("머리글 서식이 달라졌어요");
  await expect(checks).toContainText("가로 넘침");

  await model.getByRole("button", { name: "모바일 웹 390px", exact: true }).click();
  await model.getByRole("button", { name: "야간", exact: true }).click();
  await expect(frame).toHaveAttribute("width", "390");
  await expect(article).toHaveCSS("filter", "invert(1)");
  await expect(article).toHaveCSS("margin-left", "12px");
  await expect(checks).toContainText("첫 코드 블록");
  await canvas.getByRole("button", { name: "HTML", exact: true }).click();
  await expect(source).toHaveValue(original);
});
