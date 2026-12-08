import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { keywordSets } from "#lib/editor/editor-code-keywords.ts";
import {
  isSupportedLanguage,
  languageDefinition,
  type DcLanguageId,
  type EditorHighlightProfile,
} from "#lib/highlighter/catalog.ts";
import { highlightedLineIndexes } from "#lib/highlighter/highlight-lines.ts";

export type EditorCodeTokenKind = "comment" | "string" | "keyword" | "number" | "function";

export type EditorCodeToken = {
  from: number;
  to: number;
  kind: EditorCodeTokenKind;
};

export type EditorCodeLineDecorationKind = "highlight" | "addition" | "deletion";

export type EditorCodeLineDecoration = {
  from: number;
  to: number;
  kind: EditorCodeLineDecorationKind;
  empty?: boolean;
};

type CodeLineDecorationAttrs = {
  highlightLines?: unknown;
  additionLines?: unknown;
  deletionLines?: unknown;
};

type ProtectedRange = {
  from: number;
  to: number;
};

const codeBlockHighlightPluginKey = new PluginKey<DecorationSet>("dcCodeBlockHighlight");
type TokenCacheEntry = { tokens: readonly EditorCodeToken[]; bytes: number };
const tokenCache = new Map<string, TokenCacheEntry>();
const maxTokenCacheEntries = 100;
const maxTokenCacheBytes = 2 * 1024 * 1024;
const maxHighlightedEditorLineLength = 8_192;
let tokenCacheBytes = 0;

function normalizeEditorCodeLanguage(value: unknown): DcLanguageId {
  return typeof value === "string" && isSupportedLanguage(value) ? value : "cpp";
}

function cachedTokenKey(code: string, language: DcLanguageId): string {
  return `${language}\u0000${code}`;
}

function rememberTokens(key: string, tokens: readonly EditorCodeToken[]): void {
  const previous = tokenCache.get(key);
  if (previous) {
    tokenCacheBytes -= previous.bytes;
    tokenCache.delete(key);
  }
  const bytes = key.length * 2 + tokens.length * 24;
  if (bytes > maxTokenCacheBytes) return;
  tokenCache.set(key, { tokens, bytes });
  tokenCacheBytes += bytes;

  while (tokenCache.size > maxTokenCacheEntries || tokenCacheBytes > maxTokenCacheBytes) {
    const oldestKey = tokenCache.keys().next().value;
    if (!oldestKey) break;
    tokenCacheBytes -= tokenCache.get(oldestKey)?.bytes ?? 0;
    tokenCache.delete(oldestKey);
  }
}

export function editorCodeTokenCacheUsage() {
  return { entries: tokenCache.size, bytes: tokenCacheBytes, maxBytes: maxTokenCacheBytes };
}

function cloneTokens(tokens: readonly EditorCodeToken[]): EditorCodeToken[] {
  return tokens.map((token) => ({ ...token }));
}

function pushToken(
  tokens: EditorCodeToken[],
  protectedRanges: ProtectedRange[],
  token: EditorCodeToken,
): void {
  if (token.to <= token.from) {
    return;
  }

  tokens.push(token);
  protectedRanges.push({ from: token.from, to: token.to });
}

function scanProtectedTokens(
  line: string,
  lineOffset: number,
  profile: EditorHighlightProfile | undefined,
  tokens: EditorCodeToken[],
  protectedRanges: ProtectedRange[],
): void {
  let index = 0;
  const lineComments = profile?.lineComments ?? [];

  while (index < line.length) {
    if (lineComments.some((prefix) => line.startsWith(prefix, index))) {
      pushToken(tokens, protectedRanges, {
        from: lineOffset + index,
        to: lineOffset + line.length,
        kind: "comment",
      });
      return;
    }

    if (profile?.blockComment && line.startsWith("/*", index)) {
      const commentEnd = line.indexOf("*/", index + 2);
      const to = commentEnd === -1 ? line.length : commentEnd + 2;

      pushToken(tokens, protectedRanges, {
        from: lineOffset + index,
        to: lineOffset + to,
        kind: "comment",
      });
      index = to;
      continue;
    }

    const char = line[index];
    if (char === '"' || char === "'" || char === "`") {
      const quote = char;
      let end = index + 1;
      let escaped = false;

      while (end < line.length) {
        const next = line[end];

        if (escaped) {
          escaped = false;
        } else if (next === "\\") {
          escaped = true;
        } else if (next === quote) {
          end += 1;
          break;
        }

        end += 1;
      }

      pushToken(tokens, protectedRanges, {
        from: lineOffset + index,
        to: lineOffset + Math.min(end, line.length),
        kind: "string",
      });
      index = end;
      continue;
    }

    index += 1;
  }
}

function isProtected(index: number, protectedRanges: readonly ProtectedRange[]): boolean {
  // scanProtectedTokens appends non-overlapping ranges from left to right.
  let low = 0;
  let high = protectedRanges.length;

  while (low < high) {
    const middle = (low + high) >>> 1;
    const range = protectedRanges[middle];
    if (index < range.from) {
      high = middle;
    } else if (index >= range.to) {
      low = middle + 1;
    } else {
      return true;
    }
  }

  return false;
}

function scanRegexTokens(
  line: string,
  lineOffset: number,
  protectedRanges: readonly ProtectedRange[],
  regex: RegExp,
  kind: EditorCodeTokenKind,
  tokens: EditorCodeToken[],
): void {
  for (const match of line.matchAll(regex)) {
    if (match.index === undefined) {
      continue;
    }

    const from = lineOffset + match.index;
    const value = match[0] ?? "";
    const to = from + value.length;

    if (!value || isProtected(from, protectedRanges)) {
      continue;
    }

    tokens.push({ from, to, kind });
  }
}

function scanMarkdownTokens(
  line: string,
  lineOffset: number,
  protectedRanges: readonly ProtectedRange[],
  tokens: EditorCodeToken[],
): void {
  scanRegexTokens(
    line,
    lineOffset,
    protectedRanges,
    /^\s{0,3}#{1,6}(?=\s|$)|^\s{0,3}(?:[-*+]|\d+\.)\s|^\s{0,3}>+\s?/g,
    "keyword",
    tokens,
  );
  scanRegexTokens(line, lineOffset, protectedRanges, /```+[^`]*|~~~+[^~]*/g, "keyword", tokens);
  scanRegexTokens(line, lineOffset, protectedRanges, /\[[^\]]+]\([^)]+\)/g, "string", tokens);
}

function scanFunctionTokens(
  line: string,
  lineOffset: number,
  keywords: ReadonlySet<string>,
  protectedRanges: readonly ProtectedRange[],
  tokens: EditorCodeToken[],
): void {
  for (const match of line.matchAll(/\b[A-Za-z_][\w$]*(?=\s*\()/g)) {
    if (match.index === undefined) {
      continue;
    }

    const value = match[0] ?? "";
    const from = lineOffset + match.index;

    if (!value || keywords.has(value) || isProtected(from, protectedRanges)) {
      continue;
    }

    tokens.push({ from, to: from + value.length, kind: "function" });
  }
}

export function highlightCodeTokens(code: string, language: unknown): EditorCodeToken[] {
  // Large single lines otherwise create thousands of DOM spans on every keystroke.
  if (code.length > maxHighlightedEditorLineLength && !code.includes("\n")) return [];
  const normalizedLanguage = normalizeEditorCodeLanguage(language);
  const cacheKey = cachedTokenKey(code, normalizedLanguage);
  const cached = tokenCache.get(cacheKey);
  if (cached) {
    rememberTokens(cacheKey, cached.tokens);
    return cloneTokens(cached.tokens);
  }

  const tokens: EditorCodeToken[] = [];
  const profile = languageDefinition(normalizedLanguage).editor;
  const keywords = profile?.keywords ? keywordSets[profile.keywords] : [];
  const keywordSet = new Set(keywords);
  const keywordRegex = keywords.length
    ? new RegExp(`\\b(${keywords.join("|")})\\b`, profile?.caseInsensitiveKeywords ? "gi" : "g")
    : undefined;
  const lines = code.split("\n");
  let offset = 0;

  for (const line of lines) {
    if (line.length > maxHighlightedEditorLineLength) {
      offset += line.length + 1;
      continue;
    }
    const protectedRanges: ProtectedRange[] = [];
    scanProtectedTokens(line, offset, profile, tokens, protectedRanges);

    if (profile?.markdown) {
      scanMarkdownTokens(line, offset, protectedRanges, tokens);
    }

    if (keywordRegex) {
      scanRegexTokens(line, offset, protectedRanges, keywordRegex, "keyword", tokens);
    }

    scanRegexTokens(
      line,
      offset,
      protectedRanges,
      /\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)\b/g,
      "number",
      tokens,
    );
    scanFunctionTokens(line, offset, keywordSet, protectedRanges, tokens);

    offset += line.length + 1;
  }

  const sortedTokens = tokens.sort((left, right) => left.from - right.from || left.to - right.to);
  rememberTokens(cacheKey, sortedTokens);
  return cloneTokens(sortedTokens);
}

export function codeLineDecorations(
  code: string,
  attrs: CodeLineDecorationAttrs,
): EditorCodeLineDecoration[] {
  const lines = code.split("\n");
  const highlightIndexes = highlightedLineIndexes(attrs.highlightLines, lines.length);
  const additionIndexes = highlightedLineIndexes(attrs.additionLines, lines.length);
  const deletionIndexes = highlightedLineIndexes(attrs.deletionLines, lines.length);

  if (highlightIndexes.size === 0 && additionIndexes.size === 0 && deletionIndexes.size === 0) {
    return [];
  }

  const decorations: EditorCodeLineDecoration[] = [];
  let offset = 0;

  lines.forEach((line, index) => {
    const kind: EditorCodeLineDecorationKind | undefined = deletionIndexes.has(index)
      ? "deletion"
      : additionIndexes.has(index)
        ? "addition"
        : highlightIndexes.has(index)
          ? "highlight"
          : undefined;

    if (kind) {
      const lineEnd = offset + line.length;
      decorations.push(
        lineEnd > offset
          ? { from: offset, to: lineEnd, kind }
          : { from: offset, to: offset, kind, empty: true },
      );
    }

    offset += line.length + 1;
  });

  return decorations;
}

function codeLineDecorationElement(kind: EditorCodeLineDecorationKind): HTMLElement {
  const marker = document.createElement("span");
  marker.className = `dc-code-line dc-code-line-${kind}`;
  marker.setAttribute("aria-hidden", "true");
  return marker;
}

type CodeTokenizer = (code: string, language: unknown) => EditorCodeToken[];

function decorationsForCodeBlock(
  node: ProseMirrorNode,
  pos: number,
  tokenize: CodeTokenizer,
): Decoration[] {
  const decorations: Decoration[] = [];
  for (const lineDecoration of codeLineDecorations(node.textContent, node.attrs)) {
    decorations.push(
      Decoration.widget(
        pos + 1 + lineDecoration.from,
        () => codeLineDecorationElement(lineDecoration.kind),
        { side: -1 },
      ),
    );
  }

  for (const token of tokenize(node.textContent, node.attrs.language)) {
    decorations.push(
      Decoration.inline(pos + 1 + token.from, pos + 1 + token.to, {
        class: `dc-code-token dc-code-token-${token.kind}`,
      }),
    );
  }
  return decorations;
}

function codeBlockDecorations(state: EditorState, tokenize: CodeTokenizer): DecorationSet {
  const decorations: Decoration[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return;
    decorations.push(...decorationsForCodeBlock(node, pos, tokenize));
    return false;
  });
  return DecorationSet.create(state.doc, decorations);
}

function codeBlocksWithin(doc: ProseMirrorNode, from: number, to: number) {
  const blocks = new Map<number, ProseMirrorNode>();
  const start = Math.max(0, Math.min(from, doc.content.size));
  const end = Math.max(start, Math.min(to, doc.content.size));
  doc.nodesBetween(start, end, (node, pos) => {
    if (node.type.name !== "codeBlock") return;
    blocks.set(pos, node);
    return false;
  });
  for (const edge of [start, end]) {
    const resolved = doc.resolve(edge);
    for (let depth = resolved.depth; depth > 0; depth -= 1) {
      const node = resolved.node(depth);
      if (node.type.name === "codeBlock") blocks.set(resolved.before(depth), node);
    }
  }
  return blocks;
}

function updateCodeBlockDecorations(
  transaction: Transaction,
  current: DecorationSet,
  oldState: EditorState,
  newState: EditorState,
  tokenize: CodeTokenizer,
): DecorationSet {
  if (transaction.mapping.maps.length !== 1) return codeBlockDecorations(newState, tokenize);
  const mapped = current.map(transaction.mapping, newState.doc);
  const affected = new Map<number, ProseMirrorNode>();
  let removedCodeBlock = false;
  transaction.mapping.maps[0].forEach((oldFrom, oldTo, newFrom, newTo) => {
    const before = codeBlocksWithin(oldState.doc, oldFrom, oldTo);
    const after = codeBlocksWithin(newState.doc, newFrom, newTo);
    if (before.size > 0 && after.size === 0) removedCodeBlock = true;
    for (const [pos, node] of after) affected.set(pos, node);
  });
  if (removedCodeBlock) return codeBlockDecorations(newState, tokenize);
  if (affected.size === 0) return mapped;

  const obsolete: Decoration[] = [];
  const added: Decoration[] = [];
  for (const [pos, node] of affected) {
    obsolete.push(...mapped.find(pos + 1, pos + node.nodeSize - 1));
    added.push(...decorationsForCodeBlock(node, pos, tokenize));
  }
  return mapped.remove(obsolete).add(newState.doc, added);
}

export function createCodeBlockHighlightPlugin(
  tokenize: CodeTokenizer = highlightCodeTokens,
): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: codeBlockHighlightPluginKey,
    state: {
      init: (_, state) => codeBlockDecorations(state, tokenize),
      apply: (transaction, decorationSet, oldState, newState) =>
        transaction.docChanged
          ? updateCodeBlockDecorations(transaction, decorationSet, oldState, newState, tokenize)
          : decorationSet.map(transaction.mapping, transaction.doc),
    },
    props: {
      decorations(state) {
        return codeBlockHighlightPluginKey.getState(state);
      },
    },
  });
}
