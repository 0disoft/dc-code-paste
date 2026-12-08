import type { JSONContent } from "@tiptap/core";
import { normalizeEditableLinkHref } from "#lib/editor/link.ts";

type InlineMark = {
  type: string;
  attrs?: Record<string, unknown>;
};

export function textNode(text: string, marks?: InlineMark[]): JSONContent | undefined {
  if (!text) {
    return undefined;
  }

  return marks && marks.length > 0 ? { type: "text", text, marks } : { type: "text", text };
}

export function compactContent(content: Array<JSONContent | undefined>): JSONContent[] | undefined {
  const nextContent = content.filter((item): item is JSONContent => Boolean(item));
  return nextContent.length > 0 ? nextContent : undefined;
}

function isEscaped(value: string, index: number): boolean {
  let backslashes = 0;
  for (let cursor = index - 1; cursor >= 0 && value[cursor] === "\\"; cursor -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

export function findInlineCodeEnd(value: string, start: number, length: number): number {
  const runs = /`+/g;
  runs.lastIndex = start + length;
  for (let run = runs.exec(value); run; run = runs.exec(value)) {
    if (run[0].length === length) return run.index;
  }
  return -1;
}

function findMatchingBracket(value: string, start: number, open: string, close: string): number {
  let depth = 1;
  for (let index = start; index < value.length; index += 1) {
    if (isEscaped(value, index)) continue;
    if (value[index] === open) depth += 1;
    if (value[index] === close && --depth === 0) return index;
  }
  return -1;
}

function appendNodes(content: JSONContent[], nodes: JSONContent[], mark?: InlineMark) {
  for (const node of nodes) {
    let marks = node.marks;
    if (mark) {
      if (!marks?.some((existing) => existing.type === "code")) {
        marks = [mark, ...(marks ?? [])];
      } else if (mark.type === "link") {
        // The editor's code mark excludes other marks. Keep the link usable.
        marks = [mark];
      }
    }
    if (node.type === "hardBreak") {
      content.push(marks?.length ? { ...node, marks } : node);
      continue;
    }
    if (node.type !== "text" || !node.text) continue;
    const previous = content.at(-1);
    if (previous?.type === "text" && JSON.stringify(previous.marks) === JSON.stringify(marks)) {
      previous.text = `${previous.text ?? ""}${node.text}`;
    } else {
      content.push(
        marks?.length
          ? { type: "text", text: node.text, marks }
          : { type: "text", text: node.text },
      );
    }
  }
}

function parseInlineSegment(
  value: string,
  start = 0,
  closing?: string,
  depth = 0,
): { content: JSONContent[]; index: number; closed: boolean } {
  const content: JSONContent[] = [];
  let plain = "";
  let index = start;
  const flush = () => {
    if (plain) appendNodes(content, [{ type: "text", text: plain }]);
    plain = "";
  };

  while (index < value.length) {
    const char = value[index] ?? "";
    const next = value[index + 1] ?? "";
    if (closing && value.startsWith(closing, index) && !isEscaped(value, index)) {
      const nestedBold =
        closing.length === 1 &&
        value.startsWith(char.repeat(2), index) &&
        !value.startsWith(char.repeat(3), index) &&
        next === char &&
        Boolean(value[index + 2] && !/\s/.test(value[index + 2]));
      if (!nestedBold) {
        flush();
        return { content, index: index + closing.length, closed: true };
      }
    }

    if (char === "\\" && next === "\n") {
      flush();
      content.push({ type: "hardBreak" });
      index += 2;
      while (/[ \t]/.test(value[index] ?? "")) index += 1;
      continue;
    }

    if (char === "\n") {
      const hardBreak = plain.endsWith("  ");
      plain = plain.replace(/[ \t]+$/, "");
      if (hardBreak) {
        flush();
        content.push({ type: "hardBreak" });
      } else {
        plain += " ";
      }
      index += 1;
      while (/[ \t]/.test(value[index] ?? "")) index += 1;
      continue;
    }

    if (char === "\\" && next && /[!-/:-@[-`{-~]/.test(next)) {
      plain += next;
      index += 2;
      continue;
    }

    if (char === "`") {
      const run = /^`+/.exec(value.slice(index))?.[0] ?? "`";
      const end = findInlineCodeEnd(value, index, run.length);
      if (end > index + run.length) {
        const raw = value.slice(index + run.length, end).replace(/\n/g, " ");
        const code = /^ .* $/.test(raw) && raw.trim() ? raw.slice(1, -1) : raw;
        flush();
        appendNodes(content, [{ type: "text", text: code }], {
          type: "code",
        });
        index = end + run.length;
        continue;
      }
      plain += run;
      index += run.length;
      continue;
    }

    if (char === "[") {
      const labelEnd = findMatchingBracket(value, index + 1, "[", "]");
      if (labelEnd >= 0 && value[labelEnd + 1] === "(") {
        const urlStart = labelEnd + 2;
        const angleEnd = value[urlStart] === "<" ? value.indexOf(">", urlStart + 1) : -1;
        const angleDestination = angleEnd >= 0 && value[angleEnd + 1] === ")";
        const urlEnd = angleDestination
          ? angleEnd + 1
          : findMatchingBracket(value, urlStart, "(", ")");
        if (urlEnd >= 0) {
          const raw = value.slice(index, urlEnd + 1);
          const href = normalizeEditableLinkHref(
            angleDestination
              ? value.slice(urlStart + 1, angleEnd)
              : value.slice(urlStart, urlEnd).replace(/\\([()])/g, "$1"),
          );
          flush();
          if (href) {
            const label = value.slice(index + 1, labelEnd);
            const link = {
              type: "link",
              attrs: { href, target: "_blank", rel: "noopener noreferrer" },
            };
            const labelNodes =
              depth < 16
                ? parseInlineSegment(label, 0, undefined, depth + 1).content
                : [{ type: "text", text: label }];
            appendNodes(content, labelNodes, link);
          } else {
            appendNodes(content, [{ type: "text", text: raw }]);
          }
          index = urlEnd + 1;
          continue;
        }
      }
    }

    if (char === "*" || char === "_") {
      const prev = value[index - 1] ?? "";
      const inWord = char === "_" && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next);
      if (!inWord && next && !/\s/.test(next) && depth < 16) {
        const delimiter = next === char ? char.repeat(2) : char;
        if (value.indexOf(delimiter, index + delimiter.length) < 0) {
          plain += char;
          index += 1;
          continue;
        }
        const nested = parseInlineSegment(value, index + delimiter.length, delimiter, depth + 1);
        if (nested.closed && nested.content.length > 0) {
          flush();
          appendNodes(content, nested.content, {
            type: delimiter.length === 2 ? "bold" : "italic",
          });
          index = nested.index;
          continue;
        }
      }
    }

    plain += char;
    index += 1;
  }

  flush();
  return { content, index, closed: false };
}

export function containsMarkdownInlineToken(value: string): boolean {
  return parseMarkdownInline(value)?.some((node) => (node.marks?.length ?? 0) > 0) ?? false;
}

export function parseMarkdownInline(value: string): JSONContent[] | undefined {
  return compactContent(parseInlineSegment(value).content);
}

export function parseMarkdownLinkLine(value: string) {
  const parts = parseMarkdownInline(value.trim());
  const href = parts?.[0]?.marks?.find((mark) => mark.type === "link")?.attrs?.href;
  if (
    typeof href !== "string" ||
    !parts?.every(
      (part) =>
        part.type === "text" &&
        part.marks?.some((mark) => mark.type === "link" && mark.attrs?.href === href),
    )
  )
    return undefined;
  return { href, label: parts.map((part) => part.text).join("") };
}
