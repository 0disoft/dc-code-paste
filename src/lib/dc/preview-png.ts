const maxCanvasSide = 16_384;
const maxCanvasPixels = 16_000_000;

export class PreviewPngSizeError extends Error {}

export async function renderPreviewPng(surface: HTMLElement): Promise<Blob> {
  const width = Math.ceil(surface.getBoundingClientRect().width);
  if (!width) throw new Error("Preview is hidden.");

  const preview = surface.cloneNode(true) as HTMLElement;
  preview.style.width = `${width}px`;
  preview.style.margin = "0";
  preview.style.minHeight = "0";
  const stage = document.createElement("div");
  stage.inert = true;
  stage.setAttribute("aria-hidden", "true");
  stage.style.cssText = "position:fixed;top:0;left:-100000px;pointer-events:none";
  stage.append(preview);
  document.body.append(stage);

  try {
    const { default: html2canvas } = await import("html2canvas-pro");
    await document.fonts.ready;
    const height = Math.ceil(preview.getBoundingClientRect().height);
    if (!height) throw new Error("Preview has no content.");
    const scale = Math.min(
      2,
      maxCanvasSide / width,
      maxCanvasSide / height,
      Math.sqrt(maxCanvasPixels / (width * height)),
    );
    if (scale < 0.5) throw new PreviewPngSizeError("Preview exceeds the PNG size limit.");

    const canvas = await html2canvas(preview, { backgroundColor: null, logging: false, scale });
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) => (png ? resolve(png) : reject(new Error("The browser did not encode a PNG."))),
        "image/png",
      );
    });
  } finally {
    stage.remove();
  }
}
