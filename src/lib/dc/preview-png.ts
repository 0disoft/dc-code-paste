import { renderedDcArticle, type DcRenderedArticle } from "./export/rendered-article";

const maxCanvasSide = 16_384;
const maxCanvasPixels = 16_000_000;
const preferredScale = 2;
const preferredPartHeight = 4096;

export class PreviewPngSizeError extends Error {}

export type PngPart = {
  start: number;
  end: number;
  pixels: { width: number; height: number } | undefined;
};

function pngScale(width: number, height: number) {
  return Math.min(
    preferredScale,
    maxCanvasSide / width,
    maxCanvasSide / height,
    Math.sqrt(maxCanvasPixels / (width * height)),
  );
}

export function planPngParts(width: number, blockHeights: readonly number[], frameHeight: number) {
  const limit = Math.min(
    preferredPartHeight,
    maxCanvasSide / preferredScale,
    Math.floor(maxCanvasPixels / (width * preferredScale ** 2)),
  );
  const parts: PngPart[] = [];
  let start = 0;
  let height = frameHeight;
  function addPart(end: number) {
    const scale = pngScale(width, height);
    parts.push({
      start,
      end,
      pixels:
        scale >= 0.5
          ? { width: Math.floor(width * scale), height: Math.floor(height * scale) }
          : undefined,
    });
    start = end;
    height = frameHeight;
  }
  for (const [index, blockHeight] of blockHeights.entries()) {
    if (index > start && height + blockHeight > limit) addPart(index);
    height += blockHeight;
  }
  if (blockHeights.length) addPart(blockHeights.length);
  return parts;
}

async function withPngStage<T>(
  preview: HTMLElement,
  width: number,
  work: (stage: HTMLElement) => Promise<T>,
) {
  const doc = preview.ownerDocument;
  if (!width) throw new Error("Preview is hidden.");
  preview.style.width = `${width}px`;
  preview.style.margin = "0";
  preview.style.minHeight = "0";
  const stage = doc.createElement("div");
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  stage.style.cssText = "position:fixed;top:0;left:-100000px;pointer-events:none";
  stage.append(preview);
  doc.body.append(stage);

  try {
    await doc.fonts.ready;
    return await work(stage);
  } finally {
    stage.remove();
  }
}

function encodePng(preview: HTMLElement, width: number, signal?: AbortSignal) {
  return withPngStage(preview, width, async (stage) => {
    signal?.throwIfAborted();
    const height = Math.ceil(preview.getBoundingClientRect().height);
    if (!height) throw new Error("Preview has no content.");
    const scale = pngScale(width, height);
    if (scale < 0.5) throw new PreviewPngSizeError("Preview exceeds the PNG size limit.");
    const { default: html2canvas } = await import("html2canvas-pro");
    signal?.throwIfAborted();
    const canvas = await html2canvas(preview, {
      backgroundColor: null,
      logging: false,
      scale,
      // Each page needs just its own stage and the document's styles.
      ignoreElements: (element) =>
        !element.contains(stage) && !stage.contains(element) && !element.closest("head"),
    });
    try {
      signal?.throwIfAborted();
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (png) => (png ? resolve(png) : reject(new Error("The browser did not encode a PNG."))),
          "image/png",
        );
      });
    } finally {
      canvas.width = canvas.height = 0;
    }
  });
}

export function renderPreviewPng(surface: HTMLElement) {
  const width = Math.ceil(surface.getBoundingClientRect().width);
  return encodePng(surface.cloneNode(true) as HTMLElement, width);
}

function createPngSurface(doc: Document) {
  const surface = doc.createElement("div");
  surface.className = "preview-surface";
  surface.style.padding = "0";
  return surface;
}

export function measureArticlePng(
  doc: Document,
  article: DcRenderedArticle,
  width: number,
  signal: AbortSignal,
) {
  const preview = createPngSurface(doc);
  preview.innerHTML = article.open + article.close;
  const content = article.open ? preview.querySelector("table > tbody > tr > td")! : preview;
  const range = doc.createRange();
  range.selectNodeContents(content);
  const blocks = article.blocks.map(({ html }) => {
    const fragment = range.createContextualFragment(html);
    const nodes = { first: fragment.firstChild, last: fragment.lastChild };
    content.append(fragment);
    return nodes;
  });
  return withPngStage(preview, width, async () => {
    signal.throwIfAborted();
    const bounds = blocks.map(({ first, last }) => {
      if (!first || !last) return;
      range.setStartBefore(first);
      range.setEndAfter(last);
      const box = range.getBoundingClientRect();
      return box.height ? box : undefined;
    });
    const fullHeight = preview.getBoundingClientRect().height;
    const first = bounds.find(Boolean);
    const last = bounds.findLast(Boolean);
    if (!first || !last)
      return planPngParts(
        width,
        article.blocks.map(() => 0),
        Math.ceil(fullHeight),
      );
    let nextTop = last.bottom;
    const heights = bounds
      .map((box) => box?.top)
      .reverse()
      .map((top) => {
        if (top === undefined) return 0;
        const height = Math.max(0, nextTop - top);
        nextTop = top;
        return height;
      })
      .reverse();
    const frameHeight = Math.ceil(Math.max(0, fullHeight - (last.bottom - first.top)));
    return planPngParts(width, heights, frameHeight);
  });
}

export function renderArticlePng(
  doc: Document,
  article: DcRenderedArticle,
  width: number,
  signal?: AbortSignal,
  part?: Pick<PngPart, "start" | "end">,
) {
  const surface = createPngSurface(doc);
  surface.innerHTML = part
    ? renderedDcArticle(article.blocks.slice(part.start, part.end), article).toHtml()
    : article.toHtml();
  return encodePng(surface, width, signal);
}
