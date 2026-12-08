import { escapeHtml } from "./escape-html";
import { safeDcCodeFontFamily } from "./font-stacks";
import { compositeColor, joinStyle, sanitizeColor } from "./sanitize-style";

export type DcToken = {
  content: string;
  color?: string;
  fontStyle?: number;
};

export type DcRenderInput = {
  lines: readonly (readonly DcToken[])[];
  background: string;
  foreground: string;
  filename?: string;
  fontSize?: string;
  showBackground: boolean;
  showLineNumbers: boolean;
  lineDecorations?: readonly (DcLineDecoration | undefined)[];
};

export type DcLineDecoration = {
  background?: string;
  foreground?: string;
  borderColor?: string;
};

const fallbackBackground = "oklch(18.22% 0.017 258.21)";
const fallbackForeground = "oklch(83.86% 0.011 258.34)";

function normalizeTokenContent(content: string): string {
  return content.replace(/\t/g, "    ");
}

function escapeCodeContent(content: string): string {
  return escapeHtml(normalizeTokenContent(content)).replace(/ /g, "&nbsp;");
}

function tokenStyle(token: DcToken, foreground: string, background: string): string {
  const fontStyle = token.fontStyle ?? 0;
  return joinStyle(
    {
      color: sanitizeColor(token.color, foreground),
      "font-style": fontStyle > 0 && (fontStyle & 1) === 1 ? "italic" : undefined,
      "font-weight": fontStyle > 0 && (fontStyle & 2) === 2 ? 700 : undefined,
      "text-decoration": fontStyle > 0 && (fontStyle & 4) === 4 ? "underline" : undefined,
    },
    background,
  );
}

function renderToken(token: DcToken, foreground: string, background: string): string {
  const content = escapeCodeContent(token.content);
  if (!content) {
    return "";
  }

  return `<span style="${tokenStyle(token, foreground, background)}">${content}</span>`;
}

function renderLineNumber(
  index: number,
  foreground: string,
  width: string,
  background: string,
): string {
  const style = joinStyle(
    {
      color: foreground,
      opacity: "0.45",
      display: "inline-block",
      width,
      "padding-right": "12px",
      "text-align": "right",
      "user-select": "none",
      "box-sizing": "content-box",
      "white-space": "pre",
      "word-break": "normal",
      "overflow-wrap": "normal",
      "font-variant-numeric": "tabular-nums",
      "vertical-align": "top",
    },
    background,
  );

  return `<span style="${style}" data-dc-code-line-number="">${index + 1}</span>`;
}

export function renderDcHtml(input: DcRenderInput): string {
  const background = sanitizeColor(input.background, fallbackBackground);
  const foreground = sanitizeColor(input.foreground, fallbackForeground);
  let codeBackground = "#ffffff";
  if (input.showBackground) {
    codeBackground = compositeColor(background, fallbackBackground) ?? fallbackBackground;
  }
  const filename = input.filename?.trim();
  const hasDecorations = input.lineDecorations?.some(Boolean) ?? false;
  const codeFontFamily = safeDcCodeFontFamily();
  const blockStyle = joinStyle(
    {
      "background-color": input.showBackground ? background : undefined,
      color: foreground,
      "font-family": codeFontFamily,
      "font-size": input.fontSize ?? "14px",
      "line-height": "1.4",
      margin: filename ? 0 : "0 0 16px",
      "max-width": "100%",
      padding: input.showBackground ? "14px 16px" : 0,
      "word-break": "normal",
      "overflow-wrap": "anywhere",
    },
    fallbackBackground,
  );

  const lineNumberWidth = `${Math.min(5, Math.max(2, String(input.lines.length).length))}ch`;
  const renderedLines = input.lines.map((line, index) => {
    const decoration = input.lineDecorations?.[index];
    const lineForeground = sanitizeColor(decoration?.foreground, foreground);
    let lineBackground = codeBackground;
    if (decoration?.background) {
      const decorationBackground = sanitizeColor(decoration.background, codeBackground);
      lineBackground = compositeColor(decorationBackground, codeBackground) ?? codeBackground;
    }
    const prefix = input.showLineNumbers
      ? renderLineNumber(index, lineForeground, lineNumberWidth, lineBackground)
      : "";
    const renderedTokens = line.map((token) => renderToken(token, lineForeground, lineBackground));
    const body = renderedTokens.join("");
    const content = `${prefix}${body || "&nbsp;"}`;

    if (!decoration) {
      if (!hasDecorations) {
        const plainLineStyle = joinStyle(
          { margin: 0, padding: 0, "min-height": "1.4em" },
          codeBackground,
        );

        return `<div style="${plainLineStyle}">${content}</div>`;
      }

      const neutralLineStyle = joinStyle(
        {
          margin: input.showBackground ? "0 -16px" : undefined,
          padding: input.showBackground ? "0 16px" : undefined,
        },
        codeBackground,
      );

      return `<div style="${neutralLineStyle}">${content}</div>`;
    }

    const lineStyle = joinStyle(
      {
        margin: input.showBackground ? "0 -16px" : undefined,
        padding: input.showBackground ? "0 16px 0 12px" : "0 0 0 8px",
        "min-height": "1.4em",
        "background-color": sanitizeColor(decoration.background, "transparent"),
        color: lineForeground,
        "border-left": `4px solid ${sanitizeColor(decoration.borderColor, lineForeground)}`,
        "box-sizing": "border-box",
      },
      codeBackground,
    );

    return `<div style="${lineStyle}">${content}</div>`;
  });

  const code = `<div style="${blockStyle}" data-dc-code="">${renderedLines.join("")}</div>`;

  if (!filename) {
    return code;
  }

  const wrapperStyle = joinStyle({
    margin: "0 0 16px",
    "max-width": "100%",
    "border-radius": "7px",
    "background-color": input.showBackground ? background : undefined,
  });
  const headerStyle = joinStyle({
    display: "block",
    "background-color": "oklch(20.16% 0.018 257.49)",
    color: "oklch(89.72% 0.019 247.91)",
    "font-family": codeFontFamily,
    "font-size": "12px",
    "font-weight": 800,
    "line-height": 1.2,
    padding: "8px 12px",
    "border-bottom": "1px solid oklch(32.15% 0.026 257.34)",
    "box-sizing": "border-box",
    "white-space": "nowrap",
    overflow: "hidden",
    "text-overflow": "ellipsis",
  });

  return `<div style="${wrapperStyle}"><div style="${headerStyle}">${escapeHtml(filename)}</div>${code}</div>`;
}
