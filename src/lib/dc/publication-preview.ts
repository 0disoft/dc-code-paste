import { compositeColor, renderedTextContrast } from "./sanitize-style.ts";

export const publicationProfiles = {
  desktop: { label: "PC", width: 900, darkBackground: "#151515", invertedBackground: "#eaeaea" },
  mobile: {
    label: "모바일 웹",
    width: 390,
    darkBackground: "#121212",
    invertedBackground: "#ededed",
  },
} as const;

export type PublicationDevice = keyof typeof publicationProfiles;
export type PublicationTone = "day" | "night";

const desktopRules = `
  .post {
    max-width: 900px; overflow: hidden; color: #333;
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", Arial, sans-serif;
  }
  .post td { text-align: left; font-family: inherit; font-size: 13px; }
  .post :is(ul, ol) { padding-inline-start: 15px; }
  .post > ol, .post table ol { padding-inline-start: 20px; }
  .post > ul, .post table ul { padding-inline-start: 22px; }
  .post div { padding-bottom: 5px; }
  .post img { max-width: 100%; }
  .night .post, .night .post > * { color: #aaa !important; }
  .night .post > p div, .night .post :is(img, video) { filter: invert(1); }
  .night .post :is(table, td, th) { border-color: #b7b7b7; }
`;
const mobileRules = `
  .post { margin-inline: 12px; color: #000; font: 14px/1.5 system-ui, sans-serif; overflow-wrap: break-word; }
  .post div { padding-block: 2px; }
  .post > :is(ol, ul), .post table :is(ol, ul) { padding-inline-start: 22px; }
  .post .table-bordered { width: 100%; margin-block: 2px; border: 1px solid #dfe1ee; }
  .post .table-bordered td { border: 1px solid #dfe1ee; padding: 5px 3px; }
  .night .post td { border-color: #bbb !important; }
`;

/** Use the exporter output and a local model of the public post body. */
export function publicationPreviewDocument(
  html: string,
  device: PublicationDevice,
  tone: PublicationTone,
) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
    <style>
      body { margin: 0; background: #fff; }
      .post { word-break: break-all; }
      .night { background: ${publicationProfiles[device].darkBackground}; }
      .night .post { filter: invert(1); }
      ${device === "desktop" ? desktopRules : mobileRules}
    </style></head><body class="${tone}"><article class="post" aria-label="게시 본문">${html}</article></body></html>`;
}

export type PublicationCheck = {
  kind: "code" | "table";
  element: Element;
  contrast?: number;
  overflow: boolean;
  hasHeaders: boolean;
};

export function inspectPublicationPreview(
  document: Document,
  device: PublicationDevice,
  tone: PublicationTone,
) {
  const article = document.querySelector("article.post");
  const view = document.defaultView;
  if (!article || !view) return undefined;

  const inverted = tone === "night";
  const background = inverted ? publicationProfiles[device].invertedBackground : "#ffffff";
  const backgrounds = new Map<Element, string>();
  const backgroundAt = (element: Element): string => {
    const saved = backgrounds.get(element);
    if (saved) return saved;
    const behind =
      element === article || !element.parentElement
        ? background
        : backgroundAt(element.parentElement);
    const color = compositeColor(view.getComputedStyle(element).backgroundColor, behind) ?? behind;
    backgrounds.set(element, color);
    return color;
  };
  const bounds = article.getBoundingClientRect();
  const regions = [
    ["table", article.querySelector('table:not([role="none"]):not([role="presentation"])')],
    ["code", article.querySelector("[data-dc-code]")],
  ] as const;
  const checks: PublicationCheck[] = [];
  for (const [kind, element] of regions) {
    if (!element) continue;
    const walker = document.createTreeWalker(element, 4);
    let contrast: number | undefined;
    let samples = 0;
    for (let text = walker.nextNode(); text && samples < 64; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!parent || !text.textContent?.trim()) continue;
      const style = view.getComputedStyle(parent);
      const ratio = renderedTextContrast(
        style.color,
        backgroundAt(parent),
        inverted,
        Number(style.opacity),
      );
      if (ratio === undefined) continue;
      contrast = Math.min(contrast ?? ratio, ratio);
      samples++;
    }
    const box = element.getBoundingClientRect();
    checks.push({
      kind,
      element,
      contrast,
      overflow: element.scrollWidth > element.clientWidth + 1 || box.right > bounds.right + 1,
      hasHeaders: kind === "table" && Boolean(element.querySelector("th")),
    });
  }
  return { checks, overflow: article.scrollWidth > article.clientWidth + 1 };
}
