import { readFile, writeFile } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { getSchema } from "@tiptap/core";
import { exportDocumentToDcHtml } from "#lib/dc/export-document.ts";
import { safeProseFontFamily } from "#lib/dc/font-stacks.ts";
import { createEditorExtensions } from "#lib/editor/extensions.ts";
import { reviewMarkdownImport } from "#lib/editor/markdown-import.ts";
import { prepareMarkdownImportDocument } from "#lib/editor/markdown-import-validation.ts";
import {
  defaultWritingPreferences,
  writingBodyFontSizes,
  writingCodeFontSizes,
} from "#lib/editor/writing-defaults.ts";
import { isSupportedTheme, resolveMarkdownLanguage } from "#lib/highlighter/catalog.ts";
import type { DraftPreferences } from "#lib/editor/draft-storage.ts";

const usage = `사용법  bun run markdown:html <파일.md|-> [옵션]

  -o, --output <파일>         HTML 저장 경로. 생략하거나 -이면 표준 출력
      --language <언어>       언어 없는 코드 펜스의 기본값 (기본 cpp)
      --theme <테마>           코드 테마 (기본 github-light)
      --document-theme <값>    cleanEditorial, lightLecture, darkEditorial
      --reading-layout <값>    balanced, airy
      --body-font <글꼴>       본문 글꼴
      --body-size <크기>       본문 글자 크기 (14px~20px)
      --code-size <크기>       코드 글자 크기 (12px~18px)
      --line-numbers           코드 줄 번호 표시
      --attribution            디씨 복사와 같은 출처 문구 포함
  -h, --help                  도움말

입력 파일에 -를 지정하면 표준 입력에서 읽습니다.
경고와 오류는 표준 오류로 출력됩니다.`;

async function convert() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string", short: "o" },
      language: { type: "string" },
      theme: { type: "string" },
      "document-theme": { type: "string" },
      "reading-layout": { type: "string" },
      "body-font": { type: "string" },
      "body-size": { type: "string" },
      "code-size": { type: "string" },
      "line-numbers": { type: "boolean" },
      attribution: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    process.stdout.write(usage + "\n");
    return;
  }
  const [input] = positionals;
  if (positionals.length !== 1 || !input)
    throw new Error("Markdown 입력 파일 하나를 지정해 주세요.");

  const preferences: DraftPreferences = { ...defaultWritingPreferences };
  if (values.language !== undefined) {
    const language = resolveMarkdownLanguage(values.language);
    if (!language) throw new Error(`지원하지 않는 언어: ${values.language}`);
    preferences.language = language;
  }
  if (values.theme !== undefined) {
    if (!isSupportedTheme(values.theme))
      throw new Error(`지원하지 않는 코드 테마: ${values.theme}`);
    preferences.theme = values.theme;
  }
  const documentTheme = values["document-theme"];
  if (documentTheme !== undefined) {
    if (
      documentTheme !== "cleanEditorial" &&
      documentTheme !== "lightLecture" &&
      documentTheme !== "darkEditorial"
    ) {
      throw new Error(`지원하지 않는 문서 테마: ${documentTheme}`);
    }
    preferences.documentTheme = documentTheme;
  }
  const layout = values["reading-layout"];
  if (layout !== undefined) {
    if (layout !== "balanced" && layout !== "airy")
      throw new Error(`지원하지 않는 읽기 배치: ${layout}`);
    preferences.readingLayout = layout;
  }
  preferences.showLineNumbers = values["line-numbers"] ?? preferences.showLineNumbers;
  if (values["body-font"]) {
    preferences.bodyFontFamily = preferences.selectionFontFamily = safeProseFontFamily(
      values["body-font"],
    );
  }
  const bodySize = values["body-size"];
  if (bodySize !== undefined) {
    if (!writingBodyFontSizes.includes(bodySize))
      throw new Error(`지원하지 않는 본문 크기: ${bodySize}`);
    preferences.bodyFontSize = preferences.selectionFontSize = bodySize;
  }
  const codeSize = values["code-size"];
  if (codeSize !== undefined) {
    if (!writingCodeFontSizes.includes(codeSize))
      throw new Error(`지원하지 않는 코드 크기: ${codeSize}`);
    preferences.codeFontSize = codeSize;
  }

  const source = input === "-" ? await text(process.stdin) : await readFile(input, "utf8");
  const result = reviewMarkdownImport(source, {
    defaultLanguage: preferences.language,
    sanitizeCodeHighlightLines: true,
  });
  for (const { line, message, severity } of result.diagnostics) {
    process.stderr.write(`${severity === "error" ? "오류" : "경고"} (${line}줄) ${message}\n`);
  }
  if (result.diagnostics.some(({ severity }) => severity === "error")) {
    process.exitCode = 1;
    return;
  }

  const document = prepareMarkdownImportDocument(
    getSchema(createEditorExtensions()),
    result.document,
    preferences,
    source,
  );
  const html = await exportDocumentToDcHtml(document, {
    ...preferences,
    includeAttribution: values.attribution ?? false,
  });
  if (values.output && values.output !== "-") {
    await writeFile(values.output, html, "utf8");
  } else {
    process.stdout.write(html);
  }
}

await convert().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
