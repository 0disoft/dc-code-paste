<script lang="ts">
    import { getContext } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import type { DcRenderedArticle } from "#lib/dc/export/rendered-article.ts";
    import { downloadBlobFile } from "#lib/dc/download-file.ts";
    import { measureArticlePng, renderArticlePng, PreviewPngSizeError, type PngPart } from "#lib/dc/preview-png.ts";

    let { article, width, filename }: { article: DcRenderedArticle; width: number; filename: string } = $props();
    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    let parts = $state.raw<PngPart[]>();
    let activePart = $state<number>();
    let error = $state("");
    let message = $state("");
    let request: AbortController;

    $effect(() => {
        const current = new AbortController();
        request = current;
        parts = undefined;
        activePart = undefined;
        message = error = "";
        void measureArticlePng(document, article, width, current.signal).then((result) => {
            if (!current.signal.aborted) parts = result;
        }).catch(() => {
            if (!current.signal.aborted) error = "분할 크기를 계산하지 못했습니다. 다시 열어 주세요.";
        });
        return () => current.abort();
    });

    async function save(part: PngPart, index: number) {
        if (!part.pixels || activePart !== undefined) return;
        const signal = request.signal;
        return workspace.runPngDownload(async () => {
            activePart = index;
            message = error = "";
            try {
                const png = await renderArticlePng(document, article, width, signal, part);
                signal.throwIfAborted();
                downloadBlobFile(`${filename}-${index + 1}.png`, png);
                message = `PNG ${index + 1}번 파일 저장을 시작했습니다.`;
            } catch (cause) {
                if (!signal.aborted) {
                    error = cause instanceof PreviewPngSizeError
                        ? "이 구간이 이미지 한도를 넘었습니다. 본문에서 긴 블록을 나눈 뒤 다시 시도해 주세요."
                        : "PNG를 저장하지 못했습니다. 다시 시도해 주세요.";
                }
            } finally {
                if (!signal.aborted) activePart = undefined;
            }
        });
    }
</script>

<section class="split-options" aria-label="PNG 분할 다운로드">
    {#if parts}
        <p role="status">총 {parts.length}장 · PNG 예상 크기</p>
        <ol role="list">
            {#each parts as part, index (part.start)}
                <li>
                    <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.activeCopyChannel !== null || !part.pixels} onclick={() => save(part, index)}>
                        {activePart === index ? `PNG ${index + 1} 생성 중` : `PNG ${index + 1} 저장`}
                    </button>
                    <span>
                        {part.start + 1}{part.end > part.start + 1 ? `–${part.end}` : ""}번째 블록 ·
                        {part.pixels ? `${part.pixels.width} × ${part.pixels.height}px` : "블록이 이미지 한도를 넘었습니다"}
                    </span>
                </li>
            {/each}
        </ol>
    {:else if !error}
        <p role="status">블록별 이미지 크기를 계산하는 중입니다.</p>
    {/if}
    {#if message}<p role="status">{message}</p>{/if}
    {#if error}<p class="split-error" role="alert">{error}</p>{/if}
</section>

<style>
    .split-options { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel-2); }
    p, ol { margin: 0; }
    ol { display: grid; gap: 6px; padding: 0; list-style: none; max-height: 220px; overflow: auto; }
    li { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    span { color: var(--muted); font-size: 0.8rem; }
    .split-error { color: var(--danger); }
</style>
