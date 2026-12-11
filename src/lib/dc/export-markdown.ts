import type { JSONContent } from "@tiptap/core";
import { calloutKindFromNodeName, defaultCalloutLabel } from "#lib/editor/callout.ts";
import { defaultCalloutToneColor } from "#lib/editor/callout-palette.ts";
import { normalizeCtaGroupLayout } from "#lib/editor/cta-group.ts";
import { normalizeEditableLinkHref } from "#lib/editor/link.ts";
import { formatCodeFenceMetadata } from "#lib/editor/markdown-code-metadata.ts";
import {
  privateDocumentAttributes,
  privateNodeAttributes,
} from "#lib/editor/private-writing-metadata.ts";
import { relationFreeDocument } from "#lib/editor/relation-free-document.ts";
import {
  normalizeSentenceSource,
  sentenceSourceLabel,
} from "#lib/editor/sentence-source-format.ts";
import { defaultSummaryBoxLabel } from "#lib/editor/summary-box.ts";
import { defaultLanguage, isSupportedLanguage } from "#lib/highlighter/catalog.ts";

export type MarkdownExportLoss =
  | "appearance"
  | "privateWriting"
  | "markdownInput"
  | "sourceAnnotations"
  | "editorialBlocks"
  | "tableLayout"
  | "listLayout";
export type MarkdownExport = { markdown: string; losses: MarkdownExportLoss[] };
type Losses = Set<MarkdownExportLoss>;

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rawText(node: JSONContent): string {
  if (node.type === "hardBreak") return "\n";
  return node.text ?? (node.content ?? []).map(rawText).join("");
}

function escapeText(value: string): string {
  return value
    .replace(/[\\`*_[\]<>|]/g, "\\$&")
    .replace(/&(?=(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]*);)/gi, "\\&")
    .replace(/(^|\n)([#:~+.=-])/g, "$1\\$2")
    .replace(/(^|\n)(\d+)([.)])(?=\s)/g, "$1$2\\$3")
    .replace(/^(https?|mailto):|^(www)\./i, (prefix) => prefix.replace(/[:.]/, "\\$&"))
    .replace(/^((?:label|라벨|title|제목|color|색상|toneColor|tone-color)\s*)(:)/i, "$1\\$2");
}

function escapeProseEdges(markdown: string): string {
  // Markdown trims edge whitespace and treats leading indentation as block syntax.
  return markdown.replace(/^[ \t]+|[ \t]+$/g, (spaces) =>
    spaces.replace(/[ \t]/g, (space) => (space === "\t" ? "&#9;" : "&#32;")),
  );
}

function markdownLink(label: string, href: string): string {
  return `[${label}](<${href.replace(/[<>\\\s]/g, encodeURIComponent)}>)`;
}

function inlineCode(value: string, inTable: boolean): string {
  let length = 1;
  for (const run of value.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1);
  const marker = "`".repeat(length);
  const padding = /^`|`$/.test(value) || (/^ .* $/.test(value) && value.trim()) ? " " : "";
  const body = inTable ? value.replaceAll("|", "\\|") : value;
  return `${marker}${padding}${body}${padding}${marker}`;
}

type InlinePart = {
  text: string;
  bold: boolean;
  italic: boolean;
  code: boolean;
  href?: string;
  source?: { href: string; label: string };
};

function inlinePart(node: JSONContent, losses: Losses): InlinePart {
  const marks = node.marks ?? [];
  const has = (type: string) => marks.some((mark) => mark.type === type);
  const code = has("code");
  const source =
    !code && normalizeSentenceSource(marks.find((mark) => mark.type === "sentenceSource")?.attrs);
  if (has("sentenceSource")) losses.add("sourceAnnotations");
  if (
    marks.some((mark) => !["bold", "italic", "code", "link", "sentenceSource"].includes(mark.type))
  ) {
    losses.add("appearance");
  }
  return {
    text: rawText(node),
    bold: !code && has("bold"),
    italic: !code && has("italic"),
    code,
    href: !code
      ? normalizeEditableLinkHref(string(marks.find((mark) => mark.type === "link")?.attrs?.href))
      : undefined,
    source: source ? { href: source.href, label: sentenceSourceLabel(source) } : undefined,
  };
}

function wrapEmphasis(value: string, delimiter: string): string {
  return value.replace(/^(\s*)(\S[\s\S]*?)(\s*)$/, `$1${delimiter}$2${delimiter}$3`);
}

const inlineLayers = ["source", "href", "bold", "italic", "code"] as const;

function inlineRun(parts: InlinePart[], inTable: boolean, layer = 0, inBold = false): string {
  const kind = inlineLayers[layer];
  if (!kind) return escapeText(parts.map((part) => part.text).join("")).replace(/\n/g, "\\\n");

  let result = "";
  let start = 0;
  while (start < parts.length) {
    const first = parts[start];
    const value = first[kind];
    const key = JSON.stringify(value);
    let end = start + 1;
    while (end < parts.length && JSON.stringify(parts[end][kind]) === key) end += 1;
    const run = parts.slice(start, end);
    const body =
      kind === "code" && value
        ? inlineCode(run.map((part) => part.text).join(""), inTable)
        : inlineRun(run, inTable, layer + 1, inBold || (kind === "bold" && Boolean(value)));
    if (kind === "bold" && value) result += wrapEmphasis(body, "**");
    else if (kind === "italic" && value) {
      const startsInWord =
        /[\p{L}\p{N}]$/u.test(parts[start - 1]?.text ?? "") && /^[\p{L}\p{N}]/u.test(first.text);
      const endsInWord =
        /[\p{L}\p{N}]$/u.test(parts[end - 1]?.text ?? "") &&
        /^[\p{L}\p{N}]/u.test(parts[end]?.text ?? "");
      result += wrapEmphasis(body, inBold && !startsInWord && !endsInWord ? "_" : "*");
    } else if (kind === "href" && first.href) result += markdownLink(body, first.href);
    else if (kind === "source" && first.source) {
      result += `${body} ${markdownLink(`출처: ${escapeText(first.source.label)}`, first.source.href)}`;
    } else result += body;
    start = end;
  }
  return result;
}

function inline(node: JSONContent, losses: Losses, inTable = false): string {
  return inlineRun(
    (node.content ?? []).map((child) => inlinePart(child, losses)),
    inTable,
  );
}

function blockBody(nodes: JSONContent[], losses: Losses): string {
  return nodes
    .map((node) => block(node, losses))
    .filter(Boolean)
    .join("\n\n");
}

function codeBlock(node: JSONContent): string {
  const code = rawText(node);
  const attrs = node.attrs;
  const { filename, info } = formatCodeFenceMetadata(attrs);
  const markerChar = filename.includes("`") ? "~" : "`";
  let length = 3;
  for (const line of code.split("\n")) {
    const trimmed = line.trim();
    if (trimmed && [...trimmed].every((char) => char === markerChar))
      length = Math.max(length, trimmed.length + 1);
  }
  const fence = markerChar.repeat(length);
  const language = string(attrs?.language);
  const languageId = isSupportedLanguage(language) ? language : defaultLanguage;
  return `${fence}${languageId}${info ? ` ${info}` : ""}\n${code ? `${code}\n` : ""}${fence}`;
}

function directive(name: string, body: string): string {
  let length = 3;
  for (const line of body.split("\n")) {
    const marker = /^:{3,}$/.exec(line.trim())?.[0];
    if (marker) length = Math.max(marker.length + 1, length);
  }
  const fence = ":".repeat(length);
  return `${fence}${name}\n${body}\n${fence}`;
}

function list(node: JSONContent, losses: Losses): string {
  const requestedStart = Number(node.attrs?.start ?? 1);
  const ordered = node.type === "orderedList";
  const start = Math.min(999_999_999, Math.max(0, Math.floor(requestedStart || 0)));
  if (ordered && start !== requestedStart) losses.add("listLayout");
  return (node.content ?? [])
    .map((item, index) => {
      const [first, ...rest] = item.content ?? [];
      const marker = ordered ? `${Math.min(start + index, 999_999_999)}.` : "-";
      const indent = " ".repeat(marker.length + 1);
      const body = first ? block(first, losses) : "";
      const continuation = rest
        .map((child) => {
          const children = block(child, losses);
          if (child.type === "bulletList" || child.type === "orderedList") return children;
          return children ? `\n${children}` : "";
        })
        .filter(Boolean);
      const lines = [body, ...continuation].join("\n").split("\n");
      const itemStart = lines.shift() || "";
      return [
        itemStart ? `${marker} ${itemStart}` : marker,
        ...lines.map((line) => indent + line),
      ].join("\n");
    })
    .join("\n");
}

function pipeCell(value: string): string {
  return value.replace(/(?<!\\)\|/g, "\\|").replace(/\\\n/g, " ");
}

function table(node: JSONContent, losses: Losses): string {
  const rows = (node.content ?? []).filter((row) => row.type === "dcDataTableRow");
  const caption = node.content?.find((child) => child.type === "dcDataTableCaption");
  const width = Math.max(1, ...rows.map((row) => row.content?.length ?? 0));
  const hasHeader = rows[0]?.content?.every((cell) => cell.attrs?.header === true);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  if (caption || !hasHeader || dataRows.length === 0) losses.add("tableLayout");

  function renderRow(row?: JSONContent, heading = false): string {
    const cells = Array.from({ length: width }, (_, index) => {
      const cell = row?.content?.[index];
      if (!cell) return "";
      if (
        Number(cell.attrs?.colspan ?? 1) > 1 ||
        Number(cell.attrs?.rowspan ?? 1) > 1 ||
        Boolean(cell.attrs?.header) !== heading ||
        cell.content?.some((child) => child.type === "hardBreak")
      ) {
        losses.add("tableLayout");
      }
      return pipeCell(inline(cell, losses, true));
    });
    return `| ${cells.join(" | ")} |`;
  }
  const lines = [
    renderRow(hasHeader ? rows[0] : undefined, true),
    `| ${Array(width).fill("---").join(" | ")} |`,
  ];
  lines.push(...(dataRows.length ? dataRows.map((row) => renderRow(row)) : [renderRow()]));
  const markdown = lines.join("\n");
  return caption ? [block(caption, losses), markdown].filter(Boolean).join("\n\n") : markdown;
}

function linkBlock(node: JSONContent, losses: Losses): string {
  const href = normalizeEditableLinkHref(string(node.attrs?.href));
  const label = inline(node, losses);
  return href ? markdownLink(label || escapeText(href), href) : label;
}

function fallback(node: JSONContent, losses: Losses, title = ""): string {
  losses.add("editorialBlocks");
  return [escapeText(title), blockBody(node.content ?? [], losses)].filter(Boolean).join("\n\n");
}

function tutorialWithBlocks(children: JSONContent[], losses: Losses): string {
  const steps = children.map((step) => {
    const metadata = JSON.stringify({
      title: string(step.attrs?.title),
      number: string(step.attrs?.number),
    })
      .replaceAll("<", "\\u003c")
      .replaceAll(">", "\\u003e");
    return directive(
      "step",
      [metadata, blockBody(step.content ?? [], losses)].filter(Boolean).join("\n"),
    );
  });
  return directive("tutorial blocks", steps.join("\n\n"));
}

function editorialBlock(node: JSONContent, losses: Losses): string {
  const attrs = node.attrs;
  const children = node.content ?? [];
  const label = string(attrs?.label);

  switch (node.type) {
    case "heroBlock": {
      const [heading, subtitle, ...extra] = children;
      const lines = children.map(rawText);
      const plain = children.every((child) =>
        child.content?.every((part) => part.type === "text" && !part.marks?.length),
      );
      const safeLine = (line: string) =>
        !/[\r\n<>]|^(?:#+|[-*+]|\d+[.)])\s/.test(line) && line === line.trim() && line !== "";
      const labelLikeTitle = /^(?:label|eyebrow|kicker|라벨|분류|상단)\s*[:：]/i.test(
        lines[0] ?? "",
      );
      if (
        heading?.type !== "heading" ||
        heading.attrs?.level !== 1 ||
        (subtitle && subtitle.type !== "paragraph") ||
        extra.length ||
        !plain ||
        !lines.every(safeLine) ||
        (label && !safeLine(label)) ||
        (!label && labelLikeTitle)
      ) {
        return fallback(node, losses, label);
      }
      return directive("hero", [...(label ? [`label: ${label}`] : []), ...lines].join("\n"));
    }
    case "summaryBox": {
      const items = children.map((child) => inline(child, losses));
      if (
        !items.length ||
        items.some((item) => !item || item.includes("\n")) ||
        /[\r\n<>]/.test(label)
      )
        return fallback(node, losses, label);
      if (["tone", "alignment", "spacing"].some((key) => attrs?.[key])) losses.add("appearance");
      return directive(
        "summary",
        [`label: ${label || defaultSummaryBoxLabel}`, ...items.map((item) => `- ${item}`)].join(
          "\n",
        ),
      );
    }
    case "referenceList":
    case "ctaGroup": {
      if (
        children.some(
          (child) =>
            !normalizeEditableLinkHref(string(child.attrs?.href)) || rawText(child).includes("\n"),
        )
      )
        return fallback(node, losses);
      if (children.some((child) => child.content?.some((part) => part.marks?.length)))
        losses.add("editorialBlocks");
      if (children.some((child) => child.attrs?.variant && child.attrs.variant !== "primary"))
        losses.add("appearance");
      const name =
        node.type === "ctaGroup" ? `cta ${normalizeCtaGroupLayout(attrs?.layout)}` : "references";
      return directive(
        name,
        children
          .map((child) => {
            const href = normalizeEditableLinkHref(string(child.attrs?.href))!;
            return `- ${markdownLink(escapeText(rawText(child) || href), href)}`;
          })
          .join("\n"),
      );
    }
    case "tutorialBlock": {
      const steps: string[] = [];
      for (const step of children) {
        const title = string(step.attrs?.title);
        const number = string(step.attrs?.number);
        const [paragraph, ...extra] = step.content ?? [];
        const body = paragraph ? inline(paragraph, losses) : "";
        if (
          !/^\d{1,3}$/.test(number) ||
          extra.length ||
          (paragraph && paragraph.type !== "paragraph") ||
          /\n/.test(body) ||
          /[\r\n<>]|::| - | — | – |: /.test(title) ||
          (!title && /::| - | — | – |: /.test(body)) ||
          !body
        ) {
          return tutorialWithBlocks(children, losses);
        }
        steps.push(`${number}. ${title ? `${title} :: ` : ""}${body}`);
      }
      return directive("tutorial", steps.join("\n"));
    }
    case "tutorialStep": {
      const title = [string(attrs?.number), string(attrs?.title)].filter(Boolean).join(". ");
      return [title ? `### ${escapeText(title)}` : "", blockBody(children, losses)]
        .filter(Boolean)
        .join("\n\n");
    }
    case "comparisonBlock": {
      const titles = children.map((column) => string(column.attrs?.title));
      const paragraphs = children.map((column) =>
        (column.content ?? []).map((child) =>
          child.type === "paragraph" ? inline(child, losses) : "",
        ),
      );
      if (
        titles[0] !== "Before" ||
        titles[1] !== "After" ||
        paragraphs.some(
          (lines) => !lines.length || lines.some((line) => !line || /\n|[:：]/.test(line)),
        )
      )
        return fallback(node, losses);
      return directive(
        "comparison",
        [
          "Before:",
          ...paragraphs[0].map((line) => `- ${line}`),
          "After:",
          ...paragraphs[1].map((line) => `- ${line}`),
        ].join("\n"),
      );
    }
    case "comparisonColumn":
      return [
        attrs?.title ? `### ${escapeText(string(attrs.title))}` : "",
        blockBody(children, losses),
      ]
        .filter(Boolean)
        .join("\n\n");
    default:
      return fallback(node, losses);
  }
}

function block(node: JSONContent, losses: Losses): string {
  const attrs = node.attrs;
  const children = node.content ?? [];
  if (
    attrs &&
    Object.entries(attrs).some(
      ([key, value]) =>
        value &&
        /^(?:textAlign|align|font|lineHeight|letterSpacing|spacing|margin|padding|quoteStyle)/.test(
          key,
        ) &&
        !(key === "quoteStyle" && value === "literary"),
    )
  )
    losses.add("appearance");

  const kind = calloutKindFromNodeName(node.type);
  if (kind) {
    const label = string(attrs?.label) || defaultCalloutLabel(kind);
    const toneColor = string(attrs?.toneColor);
    if (/[\r\n<>]/.test(label)) return fallback(node, losses, label);
    return directive(
      kind,
      [
        `label: ${label}`,
        toneColor && toneColor !== defaultCalloutToneColor(kind) ? `color: ${toneColor}` : "",
        blockBody(children, losses),
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  switch (node.type) {
    case "doc":
      return blockBody(children, losses);
    case "paragraph":
      return escapeProseEdges(inline(node, losses));
    case "summaryItem":
    case "dcDataTableCaption":
      return inline(node, losses);
    case "text":
      return escapeText(rawText(node));
    case "heading":
    case "sectionHeading": {
      const body = inline(node, losses);
      const level = node.type === "sectionHeading" ? 2 : Number(attrs?.level ?? 1);
      if (!body) return "";
      if (body.includes("\n") || (level === 2 && node.type === "heading"))
        losses.add("editorialBlocks");
      const title = body.replace(/\\\n/g, " ").replace(/(^|[ \t])(#+)(?=[ \t]*$)/, "$1\\$2");
      return `${"#".repeat(Math.max(1, Math.min(6, level || 1)))} ${escapeProseEdges(title)}`;
    }
    case "blockquote":
      return blockBody(children, losses)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "horizontalRule":
      return "---";
    case "bulletList":
    case "orderedList":
      return list(node, losses);
    case "codeBlock":
      return codeBlock(node);
    case "dcDataTable":
      return table(node, losses);
    case "linkBox": {
      const href = normalizeEditableLinkHref(string(attrs?.href));
      if (!href) return fallback(node, losses);
      const [paragraph] = children;
      const plain =
        children.length === 1 &&
        paragraph.type === "paragraph" &&
        paragraph.content?.every((child) => child.type === "text" && !child.marks?.length);
      if (!plain)
        return [markdownLink(escapeText(href), href), fallback(node, losses)]
          .filter(Boolean)
          .join("\n\n");
      return directive("linkbox", markdownLink(escapeText(rawText(paragraph) || href), href));
    }
    case "ctaButton":
    case "referenceItem":
      return linkBlock(node, losses);
    default:
      return editorialBlock(node, losses);
  }
}

function containsPrivateWriting(node: JSONContent): boolean {
  const keys = node.type === "doc" ? privateDocumentAttributes : privateNodeAttributes;
  return (
    keys.some((key) => {
      const value = node.attrs?.[key];
      return Array.isArray(value) ? value.length > 0 : Boolean(value);
    }) ||
    Boolean(node.marks?.some((mark) => mark.type === "relationAnchor")) ||
    Boolean(node.content?.some(containsPrivateWriting))
  );
}

/** Convert the public document body without including draft text or private writing attributes. */
export function exportDocumentToMarkdown(
  document: JSONContent,
  hasMarkdownInput = false,
): MarkdownExport {
  const losses: Losses = new Set();
  if (containsPrivateWriting(document)) losses.add("privateWriting");
  if (hasMarkdownInput) losses.add("markdownInput");
  const body = block(relationFreeDocument(document), losses);
  return { markdown: body ? `${body}\n` : "", losses: [...losses] };
}
