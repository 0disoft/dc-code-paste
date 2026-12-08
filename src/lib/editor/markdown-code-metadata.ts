import { normalizeCodeFilename } from "#lib/highlighter/code-block-metadata.ts";
import { normalizeHighlightLines } from "#lib/highlighter/highlight-lines.ts";

const filenameKey = "filename-json";
const exactHighlightKey = "highlight-exact";
const filenamePattern = new RegExp(
  String.raw`(?:^|\s)${filenameKey}="((?:\\.|[^"\\])*)"(?=\s|$)`,
  "i",
);
const exactHighlightPattern = new RegExp(
  String.raw`(?:^|\s)${exactHighlightKey}=([0-9,-]+)(?=\s|$)`,
  "i",
);

function legacyLineField(key: string, aliases: string[]) {
  const pattern = String.raw`(?:^|\s)(?:${[key, ...aliases].join("|")})=([0-9,\s-]+)`;
  return { key, read: new RegExp(pattern, "i"), remove: new RegExp(pattern, "gi") };
}

const legacyHighlight = legacyLineField("highlight", ["highlights", "hl", "lines"]);
const additions = legacyLineField("add", ["adds", "added", "addition", "additionLines", "plus"]);
const deletions = legacyLineField("delete", [
  "deletes",
  "deleted",
  "deletion",
  "deletionLines",
  "remove",
  "removed",
  "minus",
]);

function extractFilename(value: string) {
  const encoded = filenamePattern.exec(value);
  if (encoded) {
    return {
      filename: normalizeCodeFilename(encoded[1].replace(/\\(["\\])/g, "$1")),
      info: value.replace(encoded[0], " "),
    };
  }

  const quoted = /(?:^|\s)(?:filename|file|title)="([^"]+)"/i.exec(value);
  const assigned = /(?:^|\s)(?:filename|file|title)=([^\s{}]+)/i.exec(value);
  const explicit = quoted ?? assigned;
  if (explicit) {
    return {
      filename: normalizeCodeFilename(explicit[1]),
      info: value.replace(explicit[0], " "),
    };
  }

  const bare = value
    .replace(/\{[^}]+}/g, "")
    .replace(legacyHighlight.remove, "")
    .replace(exactHighlightPattern, "")
    .replace(additions.remove, "")
    .replace(deletions.remove, "")
    .trim();
  return {
    filename: /^[\w@./\\ -]+\.[\w-]+$/.test(bare) ? normalizeCodeFilename(bare) : "",
    info: value,
  };
}

export function readCodeFenceMetadata(value = "") {
  const { filename, info } = extractFilename(value);
  const exactHighlights = exactHighlightPattern.exec(info)?.[1];
  const highlight =
    exactHighlights ?? /\{([^}]+)}/.exec(info)?.[1] ?? legacyHighlight.read.exec(info)?.[1];
  return {
    filename,
    highlightLines: normalizeHighlightLines(highlight),
    hasExactHighlights: exactHighlights !== undefined,
    additionLines: normalizeHighlightLines(additions.read.exec(info)?.[1]),
    deletionLines: normalizeHighlightLines(deletions.read.exec(info)?.[1]),
  };
}

function formatLineField(key: string, value: unknown) {
  const normalized = normalizeHighlightLines(value);
  return normalized ? `${key}=${normalized}` : "";
}

export function formatCodeFenceMetadata(attrs: Record<string, unknown> | undefined) {
  const filename = normalizeCodeFilename(attrs?.filename);
  const info = [
    filename && `${filenameKey}=${JSON.stringify(filename)}`,
    formatLineField(exactHighlightKey, attrs?.highlightLines),
    formatLineField(additions.key, attrs?.additionLines),
    formatLineField(deletions.key, attrs?.deletionLines),
  ]
    .filter(Boolean)
    .join(" ");
  return { filename, info };
}
