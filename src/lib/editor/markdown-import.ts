import type { JSONContent } from "@tiptap/core";
import type { Env, StateBlock, Token } from "markdown-it";
import {
  calloutNodeNameByKind,
  defaultCalloutLabel,
  isCalloutKind,
  type CalloutKind,
} from "#lib/editor/callout.ts";
import { normalizeCalloutToneColor } from "#lib/editor/callout-palette.ts";
import { createComparisonBlockFromText } from "#lib/editor/comparison-block.ts";
import { normalizeCtaGroupLayout, type CtaGroupLayout } from "#lib/editor/cta-group.ts";
import { createHeroBlockFromText } from "#lib/editor/hero-block.ts";
import { normalizeEditableLinkHref } from "#lib/editor/link.ts";
import { readCodeFenceMetadata } from "#lib/editor/markdown-code-metadata.ts";
import { createReferenceListFromText } from "#lib/editor/reference-list.ts";
import { createSummaryBoxFromText } from "#lib/editor/summary-box.ts";
import {
  createTutorialBlockFromText,
  normalizeTutorialStepNumber,
} from "#lib/editor/tutorial-block.ts";
import {
  compactContent,
  createMarkdownTokenizer,
  markdownInlineTokensToContent,
  findInlineCodeEnd,
  parseMarkdownInline,
  parseMarkdownLinkLine,
  textNode,
} from "#lib/editor/markdown-inline.ts";
import {
  defaultLanguage,
  resolveMarkdownLanguage,
  type DcLanguageId,
} from "#lib/highlighter/catalog.ts";
import { highlightedLineIndexes } from "#lib/highlighter/highlight-lines.ts";

type MarkdownImportOptions = {
  defaultLanguage?: DcLanguageId;
  sanitizeCodeHighlightLines?: boolean;
  nestingDepth?: number;
};

export type MarkdownDiagnostic = {
  line: number;
  severity: "warning" | "error";
  message: string;
};

export type MarkdownDiagnosticLocation = {
  endLine: number;
  blockIndex: number;
};

type ReportDiagnostic = (
  index: number,
  message: string,
  severity?: "warning" | "error",
  endIndex?: number,
) => void;

type CustomBlockMetadata = {
  label?: string;
  color?: string;
};

type CustomBlockParts = {
  metadata: CustomBlockMetadata;
  body: string;
};

type CodeFence = { marker: "`" | "~"; length: number; language?: string; info?: string };

function codeFenceOpen(line: string): CodeFence | undefined {
  const match = /^(`{3,}|~{3,})(.*)$/.exec(line.trim());
  if (!match) return undefined;
  const marker = match[1]?.[0] as "`" | "~";
  const info = match[2]?.trim() ?? "";
  if (marker === "`" && info.includes("`")) return undefined;
  const parts = /^(\S+)(?:\s+(.*))?$/.exec(info);
  return { marker, length: match[1]?.length ?? 3, language: parts?.[1], info: parts?.[2] };
}

function isCodeFenceClose(line: string, fence: CodeFence): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence.marker);
}
const standaloneMarkdownLinkPattern = /^\[([^\]]+)]\(([^)]+)\)$/;
const linkBoxLabelPattern = /^(?:linkbox|link box|링크박스|link|링크)$/i;
const customBlockStartPattern = /^(:{3,})\s*([a-zA-Z가-힣_-]+)(?:\s+(.+))?\s*$/;

export { parseMarkdownInline } from "#lib/editor/markdown-inline.ts";

function isDecorativeCodeHighlightLine(line: string): boolean {
  const trimmed = line.trim();

  return !trimmed || /^(?:[})\];,]+|end)$/i.test(trimmed);
}

function compactCodeLineNumbers(lineNumbers: readonly number[]): string {
  if (lineNumbers.length === 0) {
    return "";
  }

  const ranges: string[] = [];
  let start = lineNumbers[0] ?? 0;
  let previous = start;

  for (const line of lineNumbers.slice(1)) {
    if (line === previous + 1) {
      previous = line;
      continue;
    }

    ranges.push(start === previous ? String(start) : `${start}-${previous}`);
    start = line;
    previous = line;
  }

  ranges.push(start === previous ? String(start) : `${start}-${previous}`);
  return ranges.join(",");
}

export function sanitizeCodeHighlightLines(value: string, codeLines: readonly string[]): string {
  const lineNumbers = [...highlightedLineIndexes(value, codeLines.length)]
    .map((index) => index + 1)
    .filter((lineNumber) => !isDecorativeCodeHighlightLine(codeLines[lineNumber - 1] ?? ""))
    .sort((left, right) => left - right);

  return compactCodeLineNumbers(lineNumbers);
}

function paragraphNode(text: string): JSONContent {
  return { type: "paragraph", content: parseMarkdownInline(text.trim()) };
}

function splitMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim();
  const source = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const cells: string[] = [];
  let cell = "";
  let codeEnd = -1;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === "`") {
      const marker = /^`+/.exec(source.slice(index))?.[0] ?? "`";
      const escaped = (/\\+$/.exec(cell)?.[0].length ?? 0) % 2 === 1;
      if (index > codeEnd && !escaped) codeEnd = findInlineCodeEnd(source, index, marker.length);
      cell += marker;
      index += marker.length - 1;
      continue;
    }
    if (char === "|") {
      const backslashes = /\\+$/.exec(cell)?.[0].length ?? 0;
      if (backslashes % 2 === 1 || (index < codeEnd && backslashes > 0)) {
        cell = `${cell.slice(0, -1)}|`;
      } else {
        cells.push(cell.trim());
        cell = "";
        codeEnd = -1;
      }
    } else {
      cell += char;
    }
  }
  if (cell || !source.endsWith("|")) cells.push(cell.trim());
  return cells;
}

function isMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.includes("|") &&
    (splitMarkdownTableCells(trimmed).length >= 2 || /^\|.*[^\\]\|$/.test(trimmed))
  );
}

function isMarkdownTableSeparatorLine(line: string): boolean {
  if (!isMarkdownTableLine(line)) {
    return false;
  }

  return splitMarkdownTableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isMarkdownTableStart(header: string, separator: string): boolean {
  return isMarkdownTableLine(header) && isMarkdownTableSeparatorLine(separator);
}

function normalizeMarkdownTableRowCells(cells: string[], width: number): string[] {
  return Array.from({ length: width }, (_, index) => cells[index]?.trim() ?? "");
}

function dataTableCellNode(
  text: string,
  header: boolean,
  env: Env,
  reportLoss?: (message: string) => void,
): JSONContent {
  return {
    type: "dcDataTableCell",
    ...(header ? { attrs: { header: true } } : {}),
    content: parseMarkdownInline(text, env, reportLoss),
  };
}

function dataTableRowNode(
  cells: string[],
  header: boolean,
  env: Env,
  reportLoss?: (message: string) => void,
): JSONContent {
  return {
    type: "dcDataTableRow",
    content: cells.map((cell) => dataTableCellNode(cell, header, env, reportLoss)),
  };
}

function convertMarkdownTable(
  lines: string[],
  start: number,
  env: Env,
  report?: ReportDiagnostic,
): JSONContent {
  const headerCells = splitMarkdownTableCells(lines[0] ?? "");
  const separatorCells = splitMarkdownTableCells(lines[1] ?? "");
  const dataRows = lines.slice(2).map(splitMarkdownTableCells);
  if (separatorCells.length !== headerCells.length)
    report?.(start + 1, "표 구분선의 열 수가 제목 행과 달라 열 수를 다시 맞춥니다.");
  if (separatorCells.some((cell) => cell.includes(":")))
    report?.(start + 1, "표의 열 정렬 표시는 가져오지 않습니다.");

  const columnCount = dataRows.reduce(
    (width, cells) => Math.max(width, cells.length),
    headerCells.length,
  );
  if (headerCells.length < columnCount) report?.(start, "표 제목 행에 빈 셀을 채웁니다.");
  const rows = [headerCells, ...dataRows].map((cells, row) => {
    const line = row ? start + row + 1 : start;
    if (row && cells.length < columnCount) report?.(line, "표의 이 행에 빈 셀을 채웁니다.");
    const losses = report && new Set<string>();
    const node = dataTableRowNode(
      normalizeMarkdownTableRowCells(cells, columnCount),
      row === 0,
      env,
      losses && ((message) => losses.add(message)),
    );
    losses?.forEach((message) => report?.(line, message));
    return node;
  });
  return { type: "dcDataTable", content: rows };
}

function linkBoxNode(label: string, href: string): JSONContent | undefined {
  const normalizedHref = normalizeEditableLinkHref(href);

  if (!normalizedHref) {
    return undefined;
  }

  const visibleText = linkBoxLabelPattern.test(label.trim()) ? normalizedHref : label.trim();

  return {
    type: "linkBox",
    attrs: { href: normalizedHref },
    content: [paragraphNode(visibleText || normalizedHref)],
  };
}

function normalizeCustomBlockName(value: string): string {
  const normalized = value.trim().toLowerCase();
  const aliases: Record<string, string> = {
    히어로: "hero",
    요약: "summary",
    튜토리얼: "tutorial",
    비교: "comparison",
    참고목록: "references",
    자료목록: "references",
    링크목록: "references",
    버튼: "cta",
    버튼묶음: "cta",
    팁: "tip",
    주의: "warning",
    참고: "reference",
    강조: "emphasis",
    성공: "success",
    실패: "failure",
    실험: "experiment",
    결론: "conclusion",
    반박: "rebuttal",
  };

  return aliases[normalized] ?? normalized;
}

function customBlockStart(
  line: string,
): { name: string; info: string; marker: string } | undefined {
  const match = customBlockStartPattern.exec(line.trim());
  if (!match) {
    return undefined;
  }

  return {
    marker: match[1],
    name: normalizeCustomBlockName(match[2] ?? ""),
    info: match[3]?.trim() ?? "",
  };
}

function contentOrEmptyParagraph(document: JSONContent): JSONContent[] {
  return document.content?.length ? document.content : [{ type: "paragraph" }];
}

function collectCustomBlock(
  start: number,
  end: number,
  readLine: (line: number) => string | undefined,
): { body: string; nextIndex: number } | undefined {
  const block = customBlockStart(readLine(start) ?? "");
  if (!block) return undefined;

  const body: string[] = [];
  let fence: CodeFence | undefined;
  let index = start + 1;

  while (index < end) {
    const line = readLine(index);
    if (line === undefined) return undefined;

    if (fence && isCodeFenceClose(line, fence)) {
      fence = undefined;
    } else if (!fence) {
      fence = codeFenceOpen(line);
    }
    if (!fence && line.trim() === block.marker) {
      return { body: body.join("\n"), nextIndex: index + 1 };
    }

    body.push(line);
    index += 1;
  }

  return undefined;
}

function calloutKindFromCustomBlockName(name: string): CalloutKind | undefined {
  return isCalloutKind(name) ? name : undefined;
}

function metadataKey(line: string): { key: keyof CustomBlockMetadata; value: string } | undefined {
  const match = /^(label|라벨|title|제목|color|색상|toneColor|tone-color)\s*[:：]\s*(.+)$/i.exec(
    line.trim(),
  );

  if (!match) {
    return undefined;
  }

  const rawKey = (match[1] ?? "").toLowerCase();
  const value = match[2]?.trim() ?? "";

  if (!value) {
    return undefined;
  }

  return {
    key:
      rawKey === "color" || rawKey === "색상" || rawKey === "tonecolor" || rawKey === "tone-color"
        ? "color"
        : "label",
    value,
  };
}

function extractCustomBlockParts(body: string, allowedKeys: Array<keyof CustomBlockMetadata>) {
  const allowed = new Set<keyof CustomBlockMetadata>(allowedKeys);
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const metadata: CustomBlockMetadata = {};
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (!line.trim()) {
      index += 1;
      continue;
    }

    const parsed = metadataKey(line);
    if (!parsed || !allowed.has(parsed.key)) {
      break;
    }

    metadata[parsed.key] = parsed.value;
    index += 1;
  }

  return {
    metadata,
    body: lines.slice(index).join("\n"),
    start: index,
  } satisfies CustomBlockParts & { start: number };
}

function createCalloutBlock(
  kind: CalloutKind,
  body: string,
  options: MarkdownImportOptions,
  env: Env,
  report?: ReportDiagnostic,
) {
  const { metadata, body: contentBody, start } = extractCustomBlockParts(body, ["label", "color"]);

  return {
    type: calloutNodeNameByKind[kind],
    attrs: {
      label: metadata.label?.trim() || defaultCalloutLabel(kind),
      toneColor: normalizeCalloutToneColor(metadata.color, kind),
    },
    content: contentOrEmptyParagraph(
      parseDocument(contentBody || " ", options, offsetReporter(report, start), env),
    ),
  };
}

function ctaButtonFromLine(line: string): JSONContent | undefined {
  const trimmed = line
    .trim()
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .trim();

  if (!trimmed) {
    return undefined;
  }

  const parsedLink = parseMarkdownLinkLine(trimmed);
  if (parsedLink) {
    return {
      type: "ctaButton",
      attrs: { href: parsedLink.href },
      content: [{ type: "text", text: parsedLink.label }],
    };
  }

  const markdownLink = /^\[([^\]]+)]\(([^)]+)\)$/.exec(trimmed);
  if (markdownLink) {
    const href = normalizeEditableLinkHref(markdownLink[2] ?? "");
    const label = markdownLink[1]?.trim();

    return href && label
      ? { type: "ctaButton", attrs: { href }, content: [{ type: "text", text: label }] }
      : undefined;
  }

  const labelled = /^(.+?)(?:\s*[:：]\s*|\s+-\s+)(https?:\/\/\S+)$/i.exec(trimmed);
  if (labelled) {
    const label = labelled[1]?.trim();
    const href = normalizeEditableLinkHref(labelled[2] ?? "");

    return href && label
      ? { type: "ctaButton", attrs: { href }, content: [{ type: "text", text: label }] }
      : undefined;
  }

  const href = normalizeEditableLinkHref(trimmed);
  if (!href) {
    return undefined;
  }

  return { type: "ctaButton", attrs: { href }, content: [{ type: "text", text: href }] };
}

function createCtaGroupFromText(
  text: string,
  layout: CtaGroupLayout,
  onSkipped?: (line: number) => void,
): JSONContent | undefined {
  const buttons = text
    .split(/\r?\n/)
    .map((line, index) => {
      const button = ctaButtonFromLine(line);
      if (!button && line.trim()) onSkipped?.(index);
      return button;
    })
    .filter((button): button is JSONContent => Boolean(button));

  return buttons.length > 0
    ? {
        type: "ctaGroup",
        attrs: { layout },
        content: buttons,
      }
    : undefined;
}

function parseTutorialBlocks(
  body: string,
  options: MarkdownImportOptions,
  env: Env,
  report?: ReportDiagnostic,
): JSONContent | undefined {
  const depth = options.nestingDepth ?? 0;
  if (depth >= 16) return undefined;
  const lines = body.split("\n");
  const steps: JSONContent[] = [];
  let index = 0;
  while (index < lines.length) {
    if (!lines[index]?.trim()) {
      index += 1;
      continue;
    }
    const start = customBlockStart(lines[index]);
    const step =
      start?.name === "step"
        ? collectCustomBlock(index, lines.length, (line) => lines[line] ?? "")
        : undefined;
    if (!step) return undefined;
    const [metadata, ...content] = step.body.split("\n");
    let attrs: { title: string; number: string };
    try {
      const parsed = JSON.parse(metadata);
      if (typeof parsed?.title !== "string" || typeof parsed?.number !== "string") return undefined;
      attrs = { title: parsed.title, number: normalizeTutorialStepNumber(parsed.number) };
    } catch {
      return undefined;
    }
    const origin = index + 2;
    const document = content.some((line) => line.trim())
      ? parseDocument(
          content.join("\n"),
          { ...options, nestingDepth: depth + 1 },
          offsetReporter(report, origin),
          env,
        )
      : undefined;
    steps.push({ type: "tutorialStep", attrs, content: document?.content ?? [] });
    index = step.nextIndex;
  }
  return steps.length ? { type: "tutorialBlock", content: steps } : undefined;
}

function customBlockNode(
  name: string,
  info: string,
  body: string,
  options: MarkdownImportOptions,
  env: Env,
  report?: ReportDiagnostic,
): JSONContent | undefined {
  const calloutKind = calloutKindFromCustomBlockName(name);
  if (calloutKind) {
    return createCalloutBlock(calloutKind, body, options, env, report);
  }

  if (name === "hero") {
    return createHeroBlockFromText(body);
  }

  if (name === "linkbox" || name === "link-box") {
    const link = parseMarkdownLinkLine(body);
    return link
      ? {
          type: "linkBox",
          attrs: { href: link.href },
          content: [{ type: "paragraph", content: [textNode(link.label)!] }],
        }
      : undefined;
  }

  if (name === "summary") {
    const { metadata, body: contentBody } = extractCustomBlockParts(body, ["label"]);
    const summary = createSummaryBoxFromText(contentBody.trim() || body);

    return summary && metadata.label?.trim()
      ? { ...summary, attrs: { ...summary.attrs, label: metadata.label.trim() } }
      : summary;
  }

  if (name === "tutorial") {
    return info === "blocks"
      ? parseTutorialBlocks(body, options, env, report)
      : createTutorialBlockFromText(body);
  }

  if (name === "comparison") {
    return createComparisonBlockFromText(body);
  }

  if (name === "references" || name === "reference-list" || name === "referencelist") {
    return createReferenceListFromText(body, (line) =>
      report?.(line, "주소를 읽을 수 없어 이 참고 자료 줄을 건너뜁니다."),
    );
  }

  if (name === "cta" || name === "cta-group" || name === "ctagroup") {
    return createCtaGroupFromText(body, normalizeCtaGroupLayout(info), (line) =>
      report?.(line, "주소를 읽을 수 없어 이 버튼 줄을 건너뜁니다."),
    );
  }

  return undefined;
}

function standaloneLinkBoxNode(line: string): JSONContent | undefined {
  const trimmed = line.trim();
  const markdownLink = standaloneMarkdownLinkPattern.exec(trimmed);

  if (markdownLink && !markdownLink[2]?.startsWith("<")) {
    return linkBoxNode(markdownLink[1] ?? "", markdownLink[2] ?? "");
  }

  // URL validation accepts bare hostnames for the explicit link editor. Prose
  // needs an explicit link prefix before it can be converted automatically.
  if (!/^(?:https?:\/\/|mailto:|www\.)/i.test(trimmed)) {
    return undefined;
  }
  const normalizedHref = normalizeEditableLinkHref(trimmed);
  return normalizedHref ? linkBoxNode(normalizedHref, normalizedHref) : undefined;
}

const tokenizer = createMarkdownTokenizer();
const footnoteDefinition = /^\[\^[^\]]+\]:/;

function containerLine(state: StateBlock, line: number): string {
  return state.getLines(line, line + 1, state.blkIndent, false);
}

function outsideContainer(state: StateBlock, line: number): boolean {
  return !state.isEmpty(line) && state.sCount[line] < state.blkIndent;
}

tokenizer.block.ruler.before(
  "fence",
  "dc_directive",
  (state, start, end, silent) => {
    const opening = containerLine(state, start);
    if (!opening.trimStart().startsWith(":::") || !customBlockStart(opening)) return false;
    // Paragraph lookahead only needs to identify the opener.
    if (silent) return true;
    const collected = collectCustomBlock(start, end, (line) =>
      outsideContainer(state, line) ? undefined : containerLine(state, line),
    );
    if (!collected) return false;
    const token = state.push("dc_directive", "", 0);
    token.map = [start, collected.nextIndex];
    token.info = opening;
    token.content = collected.body;
    state.line = collected.nextIndex;
    return true;
  },
  { alt: ["paragraph", "reference"] },
);

tokenizer.block.ruler.after(
  "fence",
  "dc_table",
  (state, start, end, silent) => {
    if (start + 1 >= end || outsideContainer(state, start + 1)) return false;
    const header = containerLine(state, start);
    if (!header.includes("|")) return false;
    const separator = containerLine(state, start + 1);
    if (!isMarkdownTableStart(header, separator)) return false;
    if (silent) return true;
    let next = start + 2;
    const lines = [header, separator];
    while (next < end && !outsideContainer(state, next)) {
      const row = containerLine(state, next);
      if (!isMarkdownTableLine(row) || isMarkdownTableSeparatorLine(row)) break;
      lines.push(row);
      next += 1;
    }
    const token = state.push("dc_table", "", 0);
    token.map = [start, next];
    token.content = lines.join("\n");
    state.line = next;
    return true;
  },
  { alt: ["paragraph", "reference"] },
);

tokenizer.block.ruler.before(
  "reference",
  "dc_footnote",
  (state, start, _end, silent) => {
    const line = containerLine(state, start);
    if (!footnoteDefinition.test(line.trimStart())) return false;
    if (silent) return true;
    const token = state.push("dc_footnote", "", 0);
    token.map = [start, start + 1];
    token.content = line;
    state.line = start + 1;
    return true;
  },
  { alt: ["paragraph", "reference"] },
);

tokenizer.block.ruler.before(
  "reference",
  "dc_linkbox",
  (state, start, _end, silent) => {
    const line = containerLine(state, start);
    if (!standaloneLinkBoxNode(line)) return false;
    if (silent) return true;
    const token = state.push("dc_linkbox", "", 0);
    token.map = [start, start + 1];
    token.content = line;
    state.line = start + 1;
    return true;
  },
  { alt: ["paragraph"] },
);

function offsetReporter(report: ReportDiagnostic | undefined, offset: number) {
  return (
    report &&
    (((line, message, severity, end = line) =>
      report(offset + line, message, severity, offset + end)) satisfies ReportDiagnostic)
  );
}

function plainParagraph(text: string): JSONContent {
  return { type: "paragraph", content: compactContent([textNode(text)]) };
}

function convertCodeToken(
  token: Token,
  options: MarkdownImportOptions,
  report?: ReportDiagnostic,
): JSONContent {
  const start = token.map?.[0] ?? 0;
  const end = (token.map?.[1] ?? start + 1) - 1;
  const fallback = options.defaultLanguage ?? defaultLanguage;
  if (token.type === "code_block") {
    return {
      type: "codeBlock",
      attrs: { language: fallback },
      content: compactContent([textNode(token.content.replace(/\n$/, ""))]),
    };
  }
  const fence = codeFenceOpen(token.markup + token.info);
  const knownLanguage = resolveMarkdownLanguage(fence?.language);
  const language = knownLanguage ?? fallback;
  if (fence?.language && !knownLanguage) {
    report?.(
      start,
      `알 수 없는 코드 언어 ‘${fence.language}’. 기본 언어 ${language}로 가져옵니다.`,
    );
  }
  // A closed fence maps one line beyond the opening marker and all code lines.
  const codeWithoutDelimiterNewline = token.content.replace(/\n$/, "");
  const bodyLines = token.content ? codeWithoutDelimiterNewline.split("\n").length : 0;
  const closed = end - start === bodyLines + 1;
  const code = closed ? codeWithoutDelimiterNewline : token.content;
  if (!closed)
    report?.(start, "코드 펜스가 닫히지 않아 블록의 끝까지 코드로 가져옵니다.", "warning", end);

  const {
    filename,
    hasExactHighlights,
    highlightLines: parsedHighlights,
    additionLines,
    deletionLines,
  } = readCodeFenceMetadata(fence?.info);
  const highlightLines =
    options.sanitizeCodeHighlightLines && !hasExactHighlights
      ? sanitizeCodeHighlightLines(parsedHighlights, code.split("\n"))
      : parsedHighlights;
  return {
    type: "codeBlock",
    attrs: {
      language,
      ...(filename && { filename }),
      ...(highlightLines && { highlightLines }),
      ...(additionLines && { additionLines }),
      ...(deletionLines && { deletionLines }),
    },
    content: compactContent([textNode(code)]),
  };
}

export function parseMarkdownToDocument(
  markdown: string,
  options: MarkdownImportOptions = {},
): JSONContent {
  return parseDocument(markdown, options);
}

export function reviewMarkdownImport(markdown: string, options: MarkdownImportOptions = {}) {
  const entries: Array<{ diagnostic: MarkdownDiagnostic; location: MarkdownDiagnosticLocation }> =
    [];
  const document = parseDocument(
    markdown,
    options,
    undefined,
    undefined,
    (index, message, severity, endIndex, blockIndex) => {
      entries.push({
        diagnostic: { line: index + 1, severity, message },
        location: { endLine: endIndex + 1, blockIndex },
      });
    },
  );
  entries.sort((left, right) => left.diagnostic.line - right.diagnostic.line);
  return { document, entries, diagnostics: entries.map(({ diagnostic }) => diagnostic) };
}

function parseDocument(
  markdown: string,
  options: MarkdownImportOptions,
  report?: ReportDiagnostic,
  parentEnv?: Env,
  reportWithBlock?: (
    line: number,
    message: string,
    severity: MarkdownDiagnostic["severity"],
    end: number,
    blockIndex: number,
  ) => void,
): JSONContent {
  const env: Env = parentEnv?.references ? { references: { ...parentEnv.references } } : {};
  const tokens = tokenizer.parse(markdown, env);
  const content: JSONContent[] = [];
  let cursor = 0;
  const emit: ReportDiagnostic = (line, message, severity = "warning", end = line) => {
    report?.(line, message, severity, end);
    reportWithBlock?.(line, message, severity, end, content.length);
  };

  function readChildren(close: string, listItem = false): JSONContent[] {
    const children: JSONContent[] = [];
    while (cursor < tokens.length && tokens[cursor].type !== close) {
      children.push(...readBlock(listItem && children.length === 0));
    }
    cursor += 1;
    return children;
  }

  function readBlock(firstInList = false): JSONContent[] {
    const token = tokens[cursor++];
    const [start, after] = token.map ?? [0, 1];
    switch (token.type) {
      case "paragraph_open":
      case "heading_open": {
        const inline = tokens[cursor];
        cursor += 2;
        const lines = inline.content.split("\n");
        const losses = new Set<string>();
        const value = markdownInlineTokensToContent(inline.children ?? [], (message) =>
          losses.add(message),
        );
        for (const loss of losses) emit(start, loss, "warning", after - 1);
        if (token.type === "heading_open") {
          const level = Number(token.tag.slice(1));
          return [
            level === 2
              ? { type: "sectionHeading", content: value }
              : { type: "heading", attrs: { level }, content: value },
          ];
        }
        lines.forEach((line, index) => {
          if (customBlockStart(line))
            emit(start + index, "닫히지 않은 ::: 블록입니다. 끝에 :::를 추가하세요.", "error");
        });
        if (firstInList && /^\[[ xX]\](?:\s|$)/.test(inline.content))
          emit(start, "할 일 체크박스를 일반 목록의 텍스트로 가져옵니다.");
        return [{ type: "paragraph", content: value }];
      }
      case "blockquote_open": {
        const children = readChildren("blockquote_close");
        return [{ type: "blockquote", content: children.length ? children : [plainParagraph("")] }];
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const ordered = token.type === "ordered_list_open";
        const number = Number(token.attrGet("start") ?? 1);
        return [
          {
            type: ordered ? "orderedList" : "bulletList",
            ...(ordered && number !== 1 ? { attrs: { start: number } } : {}),
            content: readChildren(ordered ? "ordered_list_close" : "bullet_list_close"),
          },
        ];
      }
      case "list_item_open": {
        const children = readChildren("list_item_close", true);
        if (children[0]?.type !== "paragraph") children.unshift(plainParagraph(""));
        return [{ type: "listItem", content: children }];
      }
      case "hr":
        return [{ type: "horizontalRule" }];
      case "fence":
      case "code_block":
        return [convertCodeToken(token, options, emit)];
      case "dc_table":
        if (after - start < 3) {
          emit(start + 1, "본문 행이 없어 표를 일반 텍스트로 가져옵니다.");
          return [{ type: "paragraph", content: parseMarkdownInline(token.content, env) }];
        }
        return [convertMarkdownTable(token.content.split("\n"), start, env, emit)];
      case "dc_linkbox":
        if (firstInList)
          return [{ type: "paragraph", content: parseMarkdownInline(token.content, env) }];
        return [standaloneLinkBoxNode(token.content)!];
      case "dc_directive": {
        const block = customBlockStart(token.info)!;
        const depth = options.nestingDepth ?? 0;
        const nestedOptions = { ...options, nestingDepth: depth + 1 };
        const fromBody = offsetReporter(emit, start + 1);
        const partial: Array<Parameters<ReportDiagnostic>> = [];
        const node =
          depth < 16
            ? customBlockNode(
                block.name,
                block.info,
                token.content,
                nestedOptions,
                env,
                (...args) => partial.push(args),
              )
            : undefined;
        if (node) {
          for (const entry of partial) fromBody?.(...entry);
          return [node];
        }
        emit(
          start,
          `‘${block.name}’ 블록을 만들 수 없어 일반 Markdown으로 가져옵니다.`,
          "warning",
          after - 1,
        );
        const body =
          depth < 16
            ? (parseDocument(token.content, nestedOptions, fromBody, env).content ?? [])
            : [plainParagraph(token.content)];
        return [plainParagraph(token.info), ...body, plainParagraph(block.marker)];
      }
      case "dc_footnote":
        emit(start, "각주 정의를 일반 텍스트로 가져옵니다.");
        return [plainParagraph(token.content)];
      case "html_block":
        emit(start, "HTML 블록은 일반 텍스트로 가져옵니다.", "warning", after - 1);
        return [
          {
            type: "paragraph",
            content: token.content
              .replace(/\n$/, "")
              .split("\n")
              .flatMap(
                (line, index) =>
                  compactContent([index ? { type: "hardBreak" } : undefined, textNode(line)]) ?? [],
              ),
          },
        ];
      default:
        return [];
    }
  }

  while (cursor < tokens.length) content.push(...readBlock());
  return { type: "doc", content: content.length ? content : [plainParagraph("")] };
}
