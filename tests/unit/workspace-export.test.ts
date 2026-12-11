import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { exportDocumentToDcHtml, type DcExportOptions } from "#lib/dc/export-document.ts";
import { snapshotJson } from "#lib/editor/document-snapshot.ts";
import {
  renderedDcArticle,
  renderedDcBlock,
  type DcRenderedArticle,
} from "#lib/dc/export/rendered-article.ts";
import { copyDcHtmlWhenReady } from "#lib/dc/clipboard.ts";
import {
  copyDcPreview,
  createCopyFeedbackController,
  createCopyTaskController,
  createWorkspacePreviewRenderer,
  type PublicationSnapshot,
  type PreviewPublication,
  type WorkspaceCopyState,
  type CopyTaskChannel,
} from "#lib/state/workspace-export.ts";

vi.mock("#lib/dc/export-document.ts", () => ({
  exportDocumentToDcHtml: vi.fn<typeof exportDocumentToDcHtml>(),
}));
vi.mock("#lib/dc/clipboard.ts", () => ({
  copyDcHtml: vi.fn<(html: string, plainText: string) => Promise<void>>(),
  copyDcHtmlWhenReady: vi.fn<(htmlPromise: Promise<string>, plainText: string) => Promise<void>>(),
  copyPlainText: vi.fn<(text: string) => Promise<void>>(),
}));

const options: DcExportOptions = {
  theme: "github-dark",
  bodyFontFamily: "Pretendard",
  bodyFontSize: "17px",
  codeFontSize: "15px",
  showLineNumbers: false,
};

function document(text: string): JSONContent {
  return {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  };
}

function publication(document: JSONContent): PublicationSnapshot {
  return {
    document: snapshotJson(document),
    options,
    preferences: {
      ...options,
      language: "c",
      selectionFontFamily: options.bodyFontFamily,
      selectionFontSize: options.bodyFontSize,
      documentTheme: "lightLecture",
      structure: "dcTable",
    },
  };
}

function deferred() {
  let resolve!: (value: string) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<string>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createRenderer() {
  const setHtml = vi.fn<(html: string) => void>();
  const setOutput = vi.fn<(output: PreviewPublication) => void>((output) =>
    setHtml(output.article.toHtml()),
  );
  const setIsRendering = vi.fn<(isRendering: boolean) => void>();
  const setError = vi.fn<(error: string) => void>();
  const renderDocument = vi.fn<
    (
      document: PublicationSnapshot["document"],
      options: DcExportOptions,
      signal: AbortSignal,
    ) => Promise<DcRenderedArticle>
  >(async (document, options) =>
    renderedDcArticle([renderedDcBlock(await exportDocumentToDcHtml(document.toJSON(), options))]),
  );
  const renderer = createWorkspacePreviewRenderer({
    debounceMs: 90,
    renderDocument,
    setOutput,
    setIsRendering,
    setError,
  });
  return { renderer, renderDocument, setHtml, setOutput, setIsRendering, setError };
}

describe("workspace preview render lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(exportDocumentToDcHtml).mockReset();
    vi.mocked(copyDcHtmlWhenReady).mockReset();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("invalidates old results while a newer document is still debouncing", async () => {
    const old = deferred();
    vi.mocked(exportDocumentToDcHtml)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce("new-html");
    const { renderer, renderDocument, setHtml, setIsRendering } = createRenderer();
    const oldRender = renderer.renderPreview(publication(document("old")));

    renderer.schedulePreviewRender(publication(document("new")));
    expect(renderDocument.mock.calls[0][2].aborted).toBe(true);
    old.resolve("old-html");
    await oldRender;

    expect(setHtml).not.toHaveBeenCalled();
    expect(setIsRendering).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(90);
    expect(setHtml).toHaveBeenCalledExactlyOnceWith("new-html");
    expect(setIsRendering).toHaveBeenLastCalledWith(false);
  });

  it("prevents a running export from publishing after cleanup", async () => {
    const old = deferred();
    vi.mocked(exportDocumentToDcHtml).mockReturnValueOnce(old.promise);
    const { renderer, setHtml, setIsRendering } = createRenderer();
    const oldRender = renderer.renderPreview(publication(document("old")));

    renderer.clearScheduledPreviewRender();
    old.resolve("old-html");
    await oldRender;

    expect(setHtml).not.toHaveBeenCalled();
    expect(setIsRendering).toHaveBeenLastCalledWith(false);
    expect(renderer.previewRenderTimer).toBeUndefined();
  });

  it("cancels delayed work when an immediate render starts", async () => {
    vi.mocked(exportDocumentToDcHtml).mockResolvedValue("now-html");
    const { renderer, setHtml, setOutput } = createRenderer();
    const immediateDocument = document("now");
    const snapshot = publication(immediateDocument);

    renderer.schedulePreviewRender(publication(document("scheduled")));
    await renderer.renderPreview(snapshot);
    await vi.advanceTimersByTimeAsync(90);

    expect(exportDocumentToDcHtml).toHaveBeenCalledExactlyOnceWith(immediateDocument, options);
    expect(setHtml).toHaveBeenCalledExactlyOnceWith("now-html");
    expect(setOutput).toHaveBeenCalledOnce();
    expect(setOutput.mock.calls[0][0].snapshot).toBe(snapshot);
  });

  it("starts a render in the current turn when the preview is opened", () => {
    vi.mocked(exportDocumentToDcHtml).mockResolvedValue("preview-html");
    const { renderer, renderDocument } = createRenderer();
    const snapshot = publication(document("preview"));
    renderer.schedulePreviewRender(snapshot, 0);
    expect(renderer.previewRenderTimer).toBeUndefined();
    expect(renderDocument).toHaveBeenCalledExactlyOnceWith(
      snapshot.document,
      options,
      expect.any(AbortSignal),
    );
  });

  it("reports queued work as busy and coalesces rapid edits", async () => {
    vi.mocked(exportDocumentToDcHtml).mockResolvedValue("b-html");
    const { renderer, setHtml, setIsRendering } = createRenderer();
    const latestDocument = document("b");

    renderer.schedulePreviewRender(publication(document("a")));
    expect(setIsRendering).toHaveBeenLastCalledWith(true);
    renderer.schedulePreviewRender(publication(latestDocument));
    await vi.advanceTimersByTimeAsync(90);

    expect(exportDocumentToDcHtml).toHaveBeenCalledExactlyOnceWith(latestDocument, options);
    expect(setHtml).toHaveBeenCalledExactlyOnceWith("b-html");
  });

  it("keeps the latest result when the older export finishes last", async () => {
    const old = deferred();
    const next = deferred();
    vi.mocked(exportDocumentToDcHtml)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(next.promise);
    const { renderer, setHtml } = createRenderer();

    const oldRender = renderer.renderPreview(publication(document("old")));
    const nextRender = renderer.renderPreview(publication(document("new")));
    next.resolve("new-html");
    await nextRender;
    old.resolve("old-html");
    await oldRender;

    expect(setHtml).toHaveBeenCalledExactlyOnceWith("new-html");
  });

  it("does not let an old rejection reset a newer queued busy state", async () => {
    const old = deferred();
    vi.mocked(exportDocumentToDcHtml)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce("new-html");
    const { renderer, setHtml, setIsRendering } = createRenderer();
    const oldRender = renderer.renderPreview(publication(document("old")));

    renderer.schedulePreviewRender(publication(document("new")));
    old.reject(new Error("old failure"));
    await oldRender;

    expect(setHtml).not.toHaveBeenCalled();
    expect(setIsRendering).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(90);
    expect(setHtml).toHaveBeenCalledExactlyOnceWith("new-html");
  });

  it("marks the latest failed render stale and recovers on retry", async () => {
    vi.mocked(exportDocumentToDcHtml)
      .mockRejectedValueOnce(new Error("grammar chunk failed"))
      .mockResolvedValueOnce("recovered-html");
    const { renderer, setHtml, setIsRendering, setError } = createRenderer();

    renderer.schedulePreviewRender(publication(document("first")));
    await vi.advanceTimersByTimeAsync(90);
    expect(setHtml).not.toHaveBeenCalled();
    expect(setError).toHaveBeenLastCalledWith(
      "미리보기 생성에 실패했습니다. 이전 결과가 표시될 수 있습니다.",
    );
    expect(setIsRendering).toHaveBeenLastCalledWith(false);

    await renderer.renderPreview(publication(document("retry")));
    expect(setHtml).toHaveBeenCalledExactlyOnceWith("recovered-html");
    expect(setError).toHaveBeenLastCalledWith("");
  });

  it("starts clipboard write before export and rejects a stale document", async () => {
    const html = deferred();
    vi.mocked(exportDocumentToDcHtml).mockReturnValue(html.promise);
    vi.mocked(copyDcHtmlWhenReady).mockImplementation(async (pendingHtml) => {
      await pendingHtml;
    });
    const setState = vi.fn<(state: WorkspaceCopyState) => void>();
    const setManualHtml = vi.fn<(html: string) => void>();
    let current = true;

    const copy = copyDcPreview({
      document: document("first"),
      exportOptions: options,
      plainText: "first",
      isCurrent: () => current,
      setManualHtml,
      setState,
    });
    expect(copyDcHtmlWhenReady).toHaveBeenCalledOnce();
    current = false;
    html.resolve("stale-html");
    await copy;
    expect(setState).toHaveBeenCalledExactlyOnceWith("idle");
    expect(setManualHtml).toHaveBeenCalledExactlyOnceWith("");
  });

  it("offers current HTML for manual copy when every clipboard path fails", async () => {
    vi.mocked(exportDocumentToDcHtml).mockResolvedValue("current-html");
    vi.mocked(copyDcHtmlWhenReady).mockImplementation(async (pendingHtml) => {
      await pendingHtml;
      throw new Error("clipboard denied");
    });
    const setState = vi.fn<(state: WorkspaceCopyState) => void>();
    const setManualHtml = vi.fn<(html: string) => void>();
    const onCopied = vi.fn<(html: string) => void>();

    await copyDcPreview({
      document: document("current"),
      exportOptions: options,
      plainText: "current",
      isCurrent: () => true,
      setManualHtml,
      setState,
      onCopied,
    });
    expect(setManualHtml).toHaveBeenLastCalledWith("current-html");
    expect(setState).toHaveBeenLastCalledWith("error");
    expect(onCopied).not.toHaveBeenCalled();
  });

  it("records successful clipboard bytes even if editing continues while the write is acknowledged", async () => {
    vi.mocked(exportDocumentToDcHtml).mockResolvedValue("exact-copied-html");
    let current = true;
    vi.mocked(copyDcHtmlWhenReady).mockImplementation(async (pendingHtml) => {
      await pendingHtml;
      current = false;
    });
    const onCopied = vi.fn<(html: string) => void>();
    const setState = vi.fn<(state: WorkspaceCopyState) => void>();
    await copyDcPreview({
      document: document("original"),
      exportOptions: options,
      plainText: "original",
      isCurrent: () => current,
      setManualHtml: () => {},
      setState,
      onCopied,
    });
    expect(onCopied).toHaveBeenCalledExactlyOnceWith("exact-copied-html");
    expect(setState).toHaveBeenCalledExactlyOnceWith("idle");
  });

  it("reports HTML generation failure without offering an empty manual copy", async () => {
    vi.mocked(exportDocumentToDcHtml).mockRejectedValue(new Error("render failed"));
    vi.mocked(copyDcHtmlWhenReady).mockImplementation(async (pendingHtml) => {
      await pendingHtml;
    });
    const setState = vi.fn<(state: WorkspaceCopyState) => void>();
    const setManualHtml = vi.fn<(html: string) => void>();

    await copyDcPreview({
      document: document("current"),
      exportOptions: options,
      plainText: "current",
      isCurrent: () => true,
      setManualHtml,
      setState,
    });

    expect(setState).toHaveBeenLastCalledWith("render-error");
    expect(setManualHtml).toHaveBeenCalledExactlyOnceWith("");
  });

  it("waits for HTML before offering manual copy after an early clipboard failure", async () => {
    const html = deferred();
    vi.mocked(exportDocumentToDcHtml).mockReturnValue(html.promise);
    vi.mocked(copyDcHtmlWhenReady).mockRejectedValue(new Error("clipboard denied"));
    const setState = vi.fn<(state: WorkspaceCopyState) => void>();
    const setManualHtml = vi.fn<(html: string) => void>();

    const copy = copyDcPreview({
      document: document("current"),
      exportOptions: options,
      plainText: "current",
      isCurrent: () => true,
      setManualHtml,
      setState,
    });
    html.resolve("current-html");
    await copy;

    expect(setManualHtml).toHaveBeenLastCalledWith("current-html");
    expect(setState).toHaveBeenLastCalledWith("error");
  });
});

describe("copy feedback lifecycle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("does not let an older reset clear a newer copy result", async () => {
    const controller = createCopyFeedbackController();
    const publish = vi.fn<(state: WorkspaceCopyState) => void>();
    const first = controller.begin("source", publish)!;
    first.setState("copied");
    first.scheduleReset(first.setState, 100);

    await vi.advanceTimersByTimeAsync(50);
    const second = controller.begin("source", publish)!;
    second.setState("copied");
    second.scheduleReset(second.setState, 100);
    first.setState("error");
    await vi.advanceTimersByTimeAsync(50);
    expect(publish).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(publish).toHaveBeenLastCalledWith("idle");
  });

  it("cancels every channel timer and ignores pending results after disposal", async () => {
    const controller = createCopyFeedbackController();
    const publish = vi.fn<(state: WorkspaceCopyState) => void>();
    for (const channel of ["preview", "source", "guide"] as const) {
      const operation = controller.begin(channel, publish)!;
      operation.setState("copied");
      operation.scheduleReset(operation.setState, 100);
      expect(operation.isCurrent()).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(3);
    controller.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(publish).toHaveBeenCalledTimes(3);
    expect(controller.begin("source", publish)).toBeUndefined();
  });
});

describe("exclusive clipboard tasks", () => {
  it("blocks another channel until the current clipboard write finishes", async () => {
    const publish = vi.fn<(channel: CopyTaskChannel | null) => void>();
    const controller = createCopyTaskController(publish);
    const gate = deferred();
    const first = controller.run("preview", async () => {
      await gate.promise;
    });
    const competing = vi.fn<() => Promise<void>>(async () => {});
    expect(await controller.run("source", competing)).toBe(false);
    expect(await controller.run("preview", competing)).toBe(false);
    expect(competing).not.toHaveBeenCalled();
    expect(publish).toHaveBeenLastCalledWith("preview");
    gate.resolve("done");
    expect(await first).toBe(true);
    expect(publish).toHaveBeenLastCalledWith(null);
    expect(await controller.run("guide", competing)).toBe(true);
    expect(competing).toHaveBeenCalledTimes(1);
  });

  it("releases the pending state after failure so the user can retry", async () => {
    const publish = vi.fn<(channel: CopyTaskChannel | null) => void>();
    const controller = createCopyTaskController(publish);
    await expect(
      controller.run("source", async () => {
        throw new Error("Denied");
      }),
    ).rejects.toThrow("Denied");
    expect(publish).toHaveBeenLastCalledWith(null);
    expect(await controller.run("source", async () => {})).toBe(true);
  });

  it("ignores completion after the workspace is disposed", async () => {
    const publish = vi.fn<(channel: CopyTaskChannel | null) => void>();
    const controller = createCopyTaskController(publish);
    const gate = deferred();
    const pending = controller.run("preview", async () => {
      await gate.promise;
    });
    controller.dispose();
    gate.resolve("done");
    await pending;
    expect(publish).toHaveBeenCalledExactlyOnceWith("preview");
    expect(await controller.run("source", async () => {})).toBe(false);
  });
});
