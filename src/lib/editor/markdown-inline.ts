import MarkdownIt, { type Env, type Token } from "markdown-it";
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

export function findInlineCodeEnd(value: string, start: number, length: number): number {
  const runs = /`+/g;
  runs.lastIndex = start + length;
  for (let run = runs.exec(value); run; run = runs.exec(value)) {
    if (run[0].length === length) return run.index;
  }
  return -1;
}

export function createMarkdownTokenizer() {
  // HTML tokens are converted to literal text. The HTML renderer is never used.
  const parser = new MarkdownIt("commonmark", { html: true });
  parser.validateLink = (href) => Boolean(normalizeEditableLinkHref(href));
  return parser;
}

const inlineTokenizer = createMarkdownTokenizer();

export function markdownInlineTokensToContent(
  tokens: readonly Token[],
  reportLoss?: (message: string) => void,
): JSONContent[] | undefined {
  const content: JSONContent[] = [];
  const marks: InlineMark[] = [];
  const append = (text: string, activeMarks = marks) => {
    if (!text) return;
    const previous = content.at(-1);
    const nextMarks = activeMarks.length ? activeMarks : undefined;
    if (previous?.type === "text" && JSON.stringify(previous.marks) === JSON.stringify(nextMarks)) {
      previous.text = (previous.text ?? "") + text;
    } else {
      content.push(textNode(text, activeMarks.slice())!);
    }
  };

  for (const token of tokens) {
    switch (token.type) {
      case "text":
        append(token.content);
        break;
      case "softbreak":
        append(" ");
        break;
      case "hardbreak":
        content.push({ type: "hardBreak", ...(marks.length ? { marks: marks.slice() } : {}) });
        break;
      case "strong_open":
        marks.push({ type: "bold" });
        break;
      case "em_open":
        marks.push({ type: "italic" });
        break;
      case "link_open":
        marks.push({
          type: "link",
          attrs: {
            href: normalizeEditableLinkHref(String(token.attrGet("href") ?? "")) ?? "",
            target: "_blank",
            rel: "noopener noreferrer",
          },
        });
        if (token.attrGet("title")) reportLoss?.("링크의 제목 속성은 가져오지 않습니다.");
        break;
      case "strong_close":
      case "em_close":
      case "link_close":
        marks.pop();
        break;
      case "code_inline": {
        const link = marks.find((mark) => mark.type === "link");
        if (link) reportLoss?.("링크 안의 인라인 코드 서식은 일반 링크로 가져옵니다.");
        append(token.content, link ? [link] : [{ type: "code" }]);
        break;
      }
      case "image": {
        const alt = markdownInlineTokensToContent(token.children ?? [])
          ?.map((node) => node.text ?? " ")
          .join("");
        const href = token.attrGet("src");
        reportLoss?.("이미지는 대체 텍스트와 주소로 가져옵니다.");
        append([alt, href].filter(Boolean).join(" · "));
        break;
      }
      case "html_inline":
        reportLoss?.("HTML 태그는 일반 텍스트로 가져옵니다.");
        append(token.content);
        break;
    }
  }
  return content.length ? content : undefined;
}

export function containsMarkdownInlineToken(value: string): boolean {
  return parseMarkdownInline(value)?.some((node) => (node.marks?.length ?? 0) > 0) ?? false;
}

export function parseMarkdownInline(
  value: string,
  env: Env = {},
  reportLoss?: (message: string) => void,
): JSONContent[] | undefined {
  return markdownInlineTokensToContent(
    inlineTokenizer.parseInline(value, env)[0]?.children ?? [],
    reportLoss,
  );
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
