import { downloadTextFile } from "#lib/dc/download-text-file.ts";

export function createReadableHtmlFile(html: string) {
  return {
    filename: `dc-code-paste-${new Date().toISOString().replaceAll(":", "-")}.html`,
    content: `<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>dc-code-paste 글</title></head><body style="margin:0">${html}</body></html>`,
  };
}

export function downloadReadableHtml(html: string) {
  const file = createReadableHtmlFile(html);
  downloadTextFile(file.filename, file.content, "text/html;charset=utf-8");
}
