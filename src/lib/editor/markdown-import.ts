import type { JSONContent } from "@tiptap/core";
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
import { createReferenceListFromText } from "#lib/editor/reference-list.ts";
import { createSummaryBoxFromText } from "#lib/editor/summary-box.ts";
import { createTutorialBlockFromText } from "#lib/editor/tutorial-block.ts";
import { compactContent, parseMarkdownInline, textNode } from "#lib/editor/markdown-inline.ts";
import {
  defaultLanguage,
  isSupportedLanguage,
  type DcLanguageId,
} from "#lib/highlighter/catalog.ts";
import { normalizeCodeFilename } from "#lib/highlighter/code-block-metadata.ts";
import {
  highlightedLineIndexes,
  normalizeHighlightLines,
} from "#lib/highlighter/highlight-lines.ts";

type ListMarker = {
  indent: number;
  type: "bulletList" | "orderedList";
  start: number;
  text: string;
};

type ParsedMarkdownTable = {
  node: JSONContent;
  nextIndex: number;
};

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

type ReportDiagnostic = (index: number, message: string, severity?: "warning" | "error") => void;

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
  const [language, ...metadata] = info.split(/\s+/);
  return { marker, length: match[1]?.length ?? 3, language, info: metadata.join(" ") };
}

function isCodeFenceClose(line: string, fence: CodeFence): boolean {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence.marker);
}
const headingPattern = /^(#{1,6})\s+(.+)$/;
const unorderedListPattern = /^[-*+]\s+(.+)$/;
const orderedListPattern = /^(\d+)[.)]\s+(.+)$/;
const horizontalRulePattern = /^(?:[-*_]\s*){3,}$/;
const standaloneMarkdownLinkPattern = /^\[([^\]]+)]\(([^)]+)\)$/;
const linkBoxLabelPattern = /^(?:linkbox|link box|링크박스|link|링크)$/i;
const customBlockStartPattern = /^:::\s*([a-zA-Z가-힣_-]+)(?:\s+(.+))?\s*$/;
const customBlockEndPattern = /^:::\s*$/;

export { parseMarkdownInline } from "#lib/editor/markdown-inline.ts";

function resolveLanguage(value: string | undefined): DcLanguageId | undefined {
  const normalized = value?.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

  const aliases: Record<string, DcLanguageId> = {
    "c++": "cpp",
    cc: "cpp",
    fy: "fairyc",
    brc: "browniec",
    "c#": "csharp",
    cs: "csharp",
    assembly: "asm",
    nasm: "asm",
    yasm: "asm",
    js: "javascript",
    mjs: "javascript",
    ts: "typescript",
    mts: "typescript",
    md: "markdown",
    markdown: "markdown",
    mdx: "markdown",
    mmd: "mermaid",
    mermaid: "mermaid",
    jsonc: "json",
    yml: "yaml",
    mysql: "sql",
    postgres: "sql",
    postgresql: "sql",
    sqlite: "sql",
    sqlite3: "sql",
    mssql: "sql",
    udiff: "diff",
    patch: "patch",
    shell: "bash",
    sh: "bash",
    zsh: "bash",
    py: "python",
    rs: "rust",
    hs: "haskell",
  };
  const candidate = Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;

  return isSupportedLanguage(candidate) ? candidate : undefined;
}

function parseFenceHighlightLines(value: string | undefined): string {
  if (!value) {
    return "";
  }

  const braced = /\{([^}]+)}/.exec(value);
  if (braced) {
    return normalizeHighlightLines(braced[1]);
  }

  const assigned = /(?:^|\s)(?:highlight|highlights|hl|lines)=([0-9,\s-]+)/i.exec(value);
  return assigned ? normalizeHighlightLines(assigned[1]) : "";
}

function parseFenceLineRange(value: string | undefined, names: string[]): string {
  if (!value) {
    return "";
  }

  const namePattern = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const assigned = new RegExp(`(?:^|\\s)(?:${namePattern})=([0-9,\\s-]+)`, "i").exec(value);

  return assigned ? normalizeHighlightLines(assigned[1]) : "";
}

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

function parseFenceFilename(value: string | undefined): string {
  if (!value) {
    return "";
  }

  const quoted = /(?:^|\s)(?:filename|file|title)="([^"]+)"/i.exec(value);
  if (quoted) {
    return normalizeCodeFilename(quoted[1]);
  }

  const assigned = /(?:^|\s)(?:filename|file|title)=([^\s{}]+)/i.exec(value);
  if (assigned) {
    return normalizeCodeFilename(assigned[1]);
  }

  const bare = value
    .replace(/\{[^}]+}/g, "")
    .replace(/(?:^|\s)(?:highlight|highlights|hl|lines)=[0-9,\s-]+/gi, "")
    .replace(/(?:^|\s)(?:add|adds|added|addition|additionLines|plus)=[0-9,\s-]+/gi, "")
    .replace(
      /(?:^|\s)(?:delete|deletes|deleted|deletion|deletionLines|remove|removed|minus)=[0-9,\s-]+/gi,
      "",
    )
    .trim();

  return /^[\w@./\\ -]+\.[\w-]+$/.test(bare) ? normalizeCodeFilename(bare) : "";
}

function paragraphNode(text: string): JSONContent {
  return { type: "paragraph", content: parseMarkdownInline(text.trim()) };
}

function splitMarkdownTableCells(line: string): string[] {
  const trimmed = line.trim();
  const source = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const cells: string[] = [];
  let cell = "";
  for (const char of source) {
    if (char === "|") {
      const backslashes = /\\+$/.exec(cell)?.[0].length ?? 0;
      if (backslashes % 2 === 1) {
        cell = `${cell.slice(0, -1)}|`;
      } else {
        cells.push(cell.trim());
        cell = "";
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

  return trimmed.includes("|") && splitMarkdownTableCells(trimmed).length >= 2;
}

function isMarkdownTableSeparatorLine(line: string): boolean {
  if (!isMarkdownTableLine(line)) {
    return false;
  }

  return splitMarkdownTableCells(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function normalizeMarkdownTableRowCells(cells: string[], width: number): string[] {
  return Array.from({ length: width }, (_, index) => cells[index]?.trim() ?? "");
}

function dataTableCellNode(text: string, header: boolean): JSONContent {
  return {
    type: "dcDataTableCell",
    ...(header ? { attrs: { header: true } } : {}),
    content: parseMarkdownInline(text),
  };
}

function dataTableRowNode(cells: string[], header: boolean): JSONContent {
  return {
    type: "dcDataTableRow",
    content: cells.map((cell) => dataTableCellNode(cell, header)),
  };
}

function parseMarkdownTable(
  lines: string[],
  start: number,
  report?: ReportDiagnostic,
): ParsedMarkdownTable | undefined {
  const headerLine = lines[start] ?? "";
  const separatorLine = lines[start + 1] ?? "";

  if (!isMarkdownTableLine(headerLine) || !isMarkdownTableSeparatorLine(separatorLine)) {
    return undefined;
  }

  const headerCells = splitMarkdownTableCells(headerLine);
  const dataRows: string[][] = [];
  let index = start + 2;

  while (index < lines.length && isMarkdownTableLine(lines[index] ?? "")) {
    const rowLine = lines[index] ?? "";

    if (isMarkdownTableSeparatorLine(rowLine)) {
      break;
    }

    dataRows.push(splitMarkdownTableCells(rowLine));
    index += 1;
  }

  const separatorCells = splitMarkdownTableCells(separatorLine);
  if (!dataRows.length) {
    report?.(start + 1, "본문 행이 없어 표를 일반 텍스트로 가져옵니다.");
    return undefined;
  }
  if (separatorCells.length !== headerCells.length)
    report?.(start + 1, "표 구분선의 열 수가 제목 행과 달라 열 수를 다시 맞춥니다.");
  if (separatorCells.some((cell) => cell.includes(":")))
    report?.(start + 1, "표의 열 정렬 표시는 가져오지 않습니다.");
  const columnCount = dataRows.reduce(
    (width, cells) => Math.max(width, cells.length),
    headerCells.length,
  );
  if (headerCells.length < columnCount) report?.(start, "표 제목 행에 빈 셀을 채웁니다.");
  dataRows.forEach((cells, row) => {
    if (cells.length < columnCount) report?.(start + 2 + row, "표의 이 행에 빈 셀을 채웁니다.");
  });
  const rows: JSONContent[] = [
    dataTableRowNode(normalizeMarkdownTableRowCells(headerCells, columnCount), true),
    ...dataRows.map((cells) =>
      dataTableRowNode(normalizeMarkdownTableRowCells(cells, columnCount), false),
    ),
  ];

  return { node: { type: "dcDataTable", content: rows }, nextIndex: index };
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

function customBlockStart(line: string): { name: string; info: string } | undefined {
  if (customBlockEndPattern.test(line.trim())) {
    return undefined;
  }

  const match = customBlockStartPattern.exec(line.trim());
  if (!match) {
    return undefined;
  }

  return {
    name: normalizeCustomBlockName(match[1] ?? ""),
    info: match[2]?.trim() ?? "",
  };
}

function contentOrEmptyParagraph(document: JSONContent): JSONContent[] {
  return document.content?.length ? document.content : [{ type: "paragraph" }];
}

function collectCustomBlock(
  lines: string[],
  start: number,
): { body: string; nextIndex: number } | undefined {
  if (!customBlockStart(lines[start] ?? "")) {
    return undefined;
  }

  const body: string[] = [];
  let fence: CodeFence | undefined;
  let index = start + 1;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (fence && isCodeFenceClose(line, fence)) {
      fence = undefined;
    } else if (!fence) {
      fence = codeFenceOpen(line);
    }
    if (!fence && customBlockEndPattern.test(line.trim())) {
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
      parseDocument(
        contentBody || " ",
        options,
        report && ((line, ...message) => report(start + line, ...message)),
      ),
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

function customBlockNode(
  name: string,
  info: string,
  body: string,
  options: MarkdownImportOptions,
  report?: ReportDiagnostic,
): JSONContent | undefined {
  const calloutKind = calloutKindFromCustomBlockName(name);
  if (calloutKind) {
    return createCalloutBlock(calloutKind, body, options, report);
  }

  if (name === "hero") {
    return createHeroBlockFromText(body);
  }

  if (name === "summary") {
    const { metadata, body: contentBody } = extractCustomBlockParts(body, ["label"]);
    const summary = createSummaryBoxFromText(contentBody.trim() || body);

    return summary && metadata.label?.trim()
      ? { ...summary, attrs: { ...summary.attrs, label: metadata.label.trim() } }
      : summary;
  }

  if (name === "tutorial") {
    return createTutorialBlockFromText(body);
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

  if (markdownLink) {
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

function listMarker(line: string): ListMarker | undefined {
  const match = /^(\s*)([-*+]|\d+[.)])\s+(.+)$/.exec(line);
  if (!match) return undefined;
  const ordered = /^\d/.test(match[2] ?? "");
  const start = ordered ? Number.parseInt(match[2] ?? "1", 10) : 1;
  if (!Number.isSafeInteger(start) || start < 0 || start > 1_000_000) return undefined;
  return {
    indent: (match[1] ?? "").replace(/\t/g, "    ").length,
    type: ordered ? "orderedList" : "bulletList",
    start,
    text: match[3] ?? "",
  };
}

function collectList(
  lines: string[],
  startIndex: number,
  first: ListMarker,
): { node: JSONContent; nextIndex: number } {
  const items: JSONContent[] = [];
  let index = startIndex;

  while (index < lines.length) {
    const marker = listMarker(lines[index] ?? "");
    if (!marker || marker.indent !== first.indent || marker.type !== first.type) break;
    index += 1;
    let itemText = marker.text;
    const nested: JSONContent[] = [];

    while (index < lines.length) {
      const line = lines[index] ?? "";
      const nextMarker = listMarker(line);
      if (nextMarker) {
        if (nextMarker.indent <= first.indent) break;
        const child = collectList(lines, index, nextMarker);
        nested.push(child.node);
        index = child.nextIndex;
        continue;
      }
      if (!line.trim()) break;
      const indent = /^(\s*)/.exec(line)?.[1]?.replace(/\t/g, "    ").length ?? 0;
      if (indent <= first.indent || isBlockStarter(line)) break;
      itemText += `\n${line.trimStart()}`;
      index += 1;
    }

    items.push({ type: "listItem", content: [paragraphNode(itemText), ...nested] });
  }

  return {
    node: {
      type: first.type,
      ...(first.type === "orderedList" && first.start !== 1
        ? { attrs: { start: first.start } }
        : {}),
      content: items,
    },
    nextIndex: index,
  };
}

function isBlockStarter(line: string): boolean {
  const trimmed = line.trim();

  return (
    !trimmed ||
    Boolean(codeFenceOpen(trimmed)) ||
    headingPattern.test(trimmed) ||
    horizontalRulePattern.test(trimmed) ||
    Boolean(customBlockStart(trimmed)) ||
    isMarkdownTableLine(trimmed) ||
    unorderedListPattern.test(trimmed) ||
    orderedListPattern.test(trimmed) ||
    Boolean(standaloneLinkBoxNode(trimmed)) ||
    trimmed.startsWith(">")
  );
}

function collectParagraph(lines: string[], start: number): { text: string; nextIndex: number } {
  const paragraphLines: string[] = [];
  let index = start;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (index !== start && isBlockStarter(line)) {
      break;
    }

    if (!line.trim()) {
      break;
    }

    paragraphLines.push(line.trimStart());
    index += 1;
  }

  return { text: paragraphLines.join("\n"), nextIndex: index };
}

export function parseMarkdownToDocument(
  markdown: string,
  options: MarkdownImportOptions = {},
): JSONContent {
  return parseDocument(markdown, options);
}

export function reviewMarkdownImport(markdown: string, options: MarkdownImportOptions = {}) {
  const diagnostics: MarkdownDiagnostic[] = [];
  const document = parseDocument(markdown, options, (index, message, severity = "warning") => {
    diagnostics.push({ line: index + 1, severity, message });
  });
  diagnostics.sort((left, right) => left.line - right.line);
  return { document, diagnostics };
}

function parseDocument(
  markdown: string,
  options: MarkdownImportOptions,
  report?: ReportDiagnostic,
): JSONContent {
  const fallbackLanguage = options.defaultLanguage ?? defaultLanguage;
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const content: JSONContent[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    const fence = codeFenceOpen(trimmed);
    if (fence) {
      const opening = index;
      const codeLines: string[] = [];
      const knownLanguage = resolveLanguage(fence.language);
      const language = knownLanguage ?? fallbackLanguage;
      if (fence.language && !knownLanguage)
        report?.(
          opening,
          `알 수 없는 코드 언어 ‘${fence.language}’. 기본 언어 ${language}로 가져옵니다.`,
        );
      const parsedHighlightLines = parseFenceHighlightLines(fence.info);
      const additionLines = parseFenceLineRange(fence.info, [
        "add",
        "adds",
        "added",
        "addition",
        "additionLines",
        "plus",
      ]);
      const deletionLines = parseFenceLineRange(fence.info, [
        "delete",
        "deletes",
        "deleted",
        "deletion",
        "deletionLines",
        "remove",
        "removed",
        "minus",
      ]);
      const filename = parseFenceFilename(fence.info);
      index += 1;

      while (index < lines.length && !isCodeFenceClose(lines[index] ?? "", fence)) {
        codeLines.push(lines[index] ?? "");
        index += 1;
      }

      if (index < lines.length) {
        index += 1;
      } else {
        report?.(opening, "코드 펜스가 닫히지 않아 원문의 끝까지 코드로 가져옵니다.");
      }

      const highlightLines = options.sanitizeCodeHighlightLines
        ? sanitizeCodeHighlightLines(parsedHighlightLines, codeLines)
        : parsedHighlightLines;
      const attrs: Record<string, string> = { language };
      if (highlightLines) {
        attrs.highlightLines = highlightLines;
      }
      if (additionLines) {
        attrs.additionLines = additionLines;
      }
      if (deletionLines) {
        attrs.deletionLines = deletionLines;
      }
      if (filename) {
        attrs.filename = filename;
      }

      content.push({
        type: "codeBlock",
        attrs,
        content: compactContent([textNode(codeLines.join("\n"))]),
      });
      continue;
    }

    const customBlock = customBlockStart(trimmed);
    if (customBlock) {
      const collected = collectCustomBlock(lines, index);

      if (collected) {
        const origin = index + 1;
        const partial: Array<Parameters<ReportDiagnostic>> = [];
        const node = customBlockNode(
          customBlock.name,
          customBlock.info,
          collected.body,
          options,
          report && ((...diagnostic) => partial.push(diagnostic)),
        );

        if (node) {
          for (const [line, ...message] of partial) report?.(origin + line, ...message);
          content.push(node);
          index = collected.nextIndex;
          continue;
        }
        report?.(index, `‘${customBlock.name}’ 블록을 만들 수 없어 일반 Markdown으로 가져옵니다.`);
      } else {
        report?.(index, "닫히지 않은 ::: 블록입니다. 끝에 :::를 추가하세요.", "error");
      }
    }

    if (horizontalRulePattern.test(trimmed)) {
      content.push({ type: "horizontalRule" });
      index += 1;
      continue;
    }

    const table = parseMarkdownTable(lines, index, report);
    if (table) {
      content.push(table.node);
      index = table.nextIndex;
      continue;
    }

    const heading = headingPattern.exec(trimmed);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const text = heading[2] ?? "";
      content.push(
        level === 2
          ? { type: "sectionHeading", content: parseMarkdownInline(text) }
          : {
              type: "heading",
              attrs: { level: Math.min(level, 6) },
              content: parseMarkdownInline(text),
            },
      );
      index += 1;
      continue;
    }

    const linkBox = standaloneLinkBoxNode(trimmed);
    if (linkBox) {
      content.push(linkBox);
      index += 1;
      continue;
    }

    const marker = listMarker(line);
    if (marker) {
      const list = collectList(lines, index, marker);
      if (report) {
        for (let row = index; row < list.nextIndex; row += 1) {
          if (/^\[[ xX]\](?:\s|$)/.test(listMarker(lines[row] ?? "")?.text ?? ""))
            report(row, "할 일 체크박스를 일반 목록의 텍스트로 가져옵니다.");
        }
      }
      content.push(list.node);
      index = list.nextIndex;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const start = index;
      const quoteLines: string[] = [];

      while (index < lines.length && lines[index]?.trim().startsWith(">")) {
        quoteLines.push((lines[index] ?? "").trimStart().replace(/^>\s?/, ""));
        index += 1;
      }

      const depth = options.nestingDepth ?? 0;
      content.push({
        type: "blockquote",
        content:
          depth < 16
            ? contentOrEmptyParagraph(
                parseDocument(
                  quoteLines.join("\n"),
                  {
                    ...options,
                    nestingDepth: depth + 1,
                  },
                  report && ((line, ...message) => report(start + line, ...message)),
                ),
              )
            : [paragraphNode(quoteLines.join("\n"))],
      });
      continue;
    }

    const paragraph = collectParagraph(lines, index);
    if (report) {
      for (let row = index; row < paragraph.nextIndex; row += 1) {
        const source = lines[row] ?? "";
        if (/^\s*\[(?:\^)?[^\]]+\]:\s/.test(source))
          report(row, "참조 링크나 각주 정의를 일반 텍스트로 가져옵니다.");
      }
    }
    content.push(paragraphNode(paragraph.text));
    index = paragraph.nextIndex;
  }

  return {
    type: "doc",
    content: content.length > 0 ? content : [{ type: "paragraph" }],
  };
}
