<script lang="ts">
    import { getContext, onDestroy } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import { copyDcHtml, copyPlainText } from "#lib/dc/clipboard.ts";
    import { exportDocumentToPlainText } from "#lib/dc/export-plain-text.ts";
    import { downloadBlobFile, downloadTextFile } from "#lib/dc/download-file.ts";
    import { mountPreviewArticle } from "#lib/dc/preview-article.ts";
    import { PreviewPngSizeError, renderArticlePng } from "#lib/dc/preview-png.ts";
    import { copyPngWithFallback } from "#lib/state/workspace-export.ts";
    import type { DcRenderedArticle } from "#lib/dc/export/rendered-article.ts";
    import PngDownloadParts from "./PngDownloadParts.svelte";

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const filename = "dc-code-paste-selection";
    const imageWidth = 780;
    let dialog: HTMLDialogElement;
    let trigger: HTMLButtonElement;
    let request: AbortController | undefined;
    let article = $state.raw<DcRenderedArticle>();
    let blockCount = $state(0);
    let plainText = $state("");
    let error = $state("");
    let message = $state("");
    let fallback = $state.raw<"html" | "text" | Blob>();
    let splitOpen = $state(false);
    const busy = $derived(workspace.activeCopyChannel === "selection");
    onDestroy(() => request?.abort());

    async function open() {
        const selection = workspace.captureSelectedBlocks();
        const current = new AbortController();
        request?.abort();
        request = current;
        error = message = "";
        article = fallback = undefined;
        splitOpen = false;
        blockCount = selection?.blockCount ?? 0;
        dialog.showModal();
        if (!selection) {
            error = "글에서 내보낼 블록 안에 커서를 놓거나 여러 블록에 걸쳐 선택해 주세요.";
            return;
        }
        try {
            plainText = exportDocumentToPlainText(selection.snapshot.toJSON());
            const rendered = await workspace.renderSelectedBlocks(selection, current.signal);
            if (!current.signal.aborted) article = rendered;
        } catch {
            if (!current.signal.aborted) error = "선택한 블록의 미리보기를 만들지 못했습니다.";
        }
    }

    function close() {
        request?.abort();
        article = fallback = undefined;
        splitOpen = false;
        trigger?.focus({ preventScroll: true });
    }

    function copy(kind: "html" | "text" | "png") {
        const selected = article;
        const signal = request?.signal;
        if (!selected || !signal) return;
        return workspace.runSelectionCopy(async () => {
            error = message = "";
            fallback = undefined;
            try {
                if (kind === "png") {
                    const result = await copyPngWithFallback(renderArticlePng(dialog.ownerDocument, selected, imageWidth, signal));
                    signal.throwIfAborted();
                    if (result !== "copied") {
                        fallback = result;
                        message = "클립보드에 복사할 수 없습니다. PNG 파일을 저장할 수 있어요.";
                        return;
                    }
                } else if (kind === "html") {
                    await copyDcHtml(selected.toHtml(), plainText, dialog);
                } else {
                    await copyPlainText(plainText, dialog);
                }
                if (!signal.aborted) message = "선택한 블록을 복사했습니다.";
            } catch (cause) {
                if (signal.aborted) return;
                if (cause instanceof PreviewPngSizeError) {
                    splitOpen = true;
                    error = "한 장의 PNG로 만들기에는 너무 큽니다. 분할 크기를 확인해 주세요.";
                } else if (kind === "png") {
                    error = "PNG를 만들지 못했습니다. 다시 시도해 주세요.";
                } else {
                    fallback = kind;
                    message = "클립보드에 복사할 수 없습니다. 파일로 저장할 수 있어요.";
                }
            }
        });
    }

    function saveFallback() {
        if (fallback === "html" && article) {
            downloadTextFile(`${filename}.html`, `<!doctype html><meta charset="utf-8">${article.toHtml()}`, "text/html;charset=utf-8");
        } else if (fallback === "text") {
            downloadTextFile(`${filename}.txt`, plainText, "text/plain;charset=utf-8");
        } else if (fallback instanceof Blob) {
            downloadBlobFile(`${filename}.png`, fallback);
        }
    }
</script>

<div class="selection-export">
    <button class="ui-btn ui-btn--outline" type="button" bind:this={trigger} disabled={workspace.editorMountState !== "ready"} onclick={open}>선택 블록 내보내기</button>
</div>

<dialog bind:this={dialog} aria-labelledby="selection-export-title" onclose={close} onkeydown={(event) => event.stopPropagation()} oncancel={(event) => { if (busy) event.preventDefault(); }}>
    <div class="dialog-body">
        <header>
            <h2 id="selection-export-title">선택 블록 내보내기</h2>
            <button class="ui-btn ui-btn--outline" type="button" disabled={busy} onclick={() => dialog.close()}>닫기</button>
        </header>
        {#if error}<p role="alert" class="export-error">{error}</p>{/if}
        {#if article}
            <p>{blockCount}개 블록 · 텍스트 복사는 코드의 공백과 줄바꿈을 유지합니다.</p>
            <div class="selection-preview" role="region" aria-label="선택 블록 미리보기" use:mountPreviewArticle={article}></div>
            <div class="ui-inline-group">
                <button class="ui-btn ui-btn--primary" type="button" disabled={workspace.activeCopyChannel !== null} onclick={() => copy("html")}>HTML 복사</button>
                <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.activeCopyChannel !== null || !plainText} onclick={() => copy("text")}>텍스트 복사</button>
                <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.activeCopyChannel !== null} onclick={() => copy("png")}>PNG 복사</button>
                <button class="ui-btn ui-btn--outline" type="button" disabled={busy} aria-expanded={splitOpen} onclick={() => splitOpen = !splitOpen}>PNG 분할 다운로드</button>
                {#if fallback}
                    <button class="ui-btn ui-btn--outline" type="button" onclick={saveFallback}>
                        {fallback === "html" ? "HTML 파일 저장" : fallback === "text" ? "텍스트 파일 저장" : "PNG 파일 저장"}
                    </button>
                {/if}
            </div>
            {#if busy}<p role="status">선택한 블록을 복사하는 중입니다.</p>{/if}
            {#if message}<p role="status">{message}</p>{/if}
            {#if splitOpen}<PngDownloadParts {article} width={imageWidth} {filename} />{/if}
        {:else if !error}
            <p role="status">선택한 블록의 미리보기를 만드는 중입니다.</p>
        {/if}
    </div>
</dialog>

<style>
    .selection-export { display: flex; padding: 8px 12px; }
    dialog { width: min(820px, calc(100vw - 28px)); max-height: calc(100dvh - 28px); padding: 0; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--surface); color: var(--text); }
    dialog::backdrop { background: rgb(0 0 0 / 45%); }
    .dialog-body { display: grid; gap: 12px; padding: 16px; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    h2, p { margin: 0; }
    h2 { font-size: 1.1rem; }
    p { color: var(--muted); font-size: 0.85rem; }
    .selection-preview { max-height: 45dvh; overflow: auto; border: 1px solid var(--line); border-radius: var(--radius); }
    .export-error { color: var(--danger); }
</style>
