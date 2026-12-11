<script lang="ts">
    import { getContext, tick } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import Check from "@lucide/svelte/icons/check";
    import Loader2 from "@lucide/svelte/icons/loader-circle";
    import Clipboard from "@lucide/svelte/icons/clipboard";
    import Image from "@lucide/svelte/icons/image";
    import Monitor from "@lucide/svelte/icons/monitor";
    import Smartphone from "@lucide/svelte/icons/smartphone";
    import { readingLayoutOptions } from "#lib/editor/reading-layout.ts";
    import type { EmphasisPassage } from "#lib/editor/emphasis-review.ts";
    import { downloadBlobFile } from "#lib/dc/download-file.ts";
    import { PreviewPngSizeError, renderPreviewPng } from "#lib/dc/preview-png.ts";
    import { mountPreviewArticle } from "#lib/dc/preview-article.ts";
    import type { DcRenderedArticle } from "#lib/dc/export/rendered-article.ts";
    import PngDownloadParts from "./PngDownloadParts.svelte";

    type Props = {
        hidden?: boolean;
        onEmphasisNavigate: (passage: EmphasisPassage) => void;
    };

    let { hidden = false, onEmphasisNavigate }: Props = $props();

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    let previewWidth = $state<"fit" | "desktop" | "mobile">("fit");
    let comparing = $state(false);
    let reviewing = $state(false);
    let publishing = $state(false);
    let publicationDevice = $state<"desktop" | "mobile">();
    let publicationTone = $state<"day" | "night">("day");
    const showPublication = $derived(publishing && workspace.previewMode === "rendered");
    let comparisonToggle = $state<HTMLButtonElement>();
    let previewSurface = $state<HTMLDivElement>();
    type PngFeedback = "copied" | "error" | "too-large" | Blob;
    let pngResult = $state.raw<{ article: DcRenderedArticle; width: typeof previewWidth; feedback: PngFeedback }>();
    const pngFeedback = $derived(
        pngResult && pngResult.article === workspace.previewArticle && pngResult.width === previewWidth
            ? pngResult.feedback
            : undefined,
    );
    const pngDownload = $derived(typeof pngFeedback === "object" ? pngFeedback : undefined);
    const pngBusy = $derived(workspace.activeCopyChannel === "png");
    let splitSource = $state.raw<{ article: DcRenderedArticle; mode: typeof previewWidth; width: number }>();
    const pngSplit = $derived(
        splitSource?.article === workspace.previewArticle && splitSource?.mode === previewWidth
            ? splitSource
            : undefined,
    );
    const layoutLabel = $derived(readingLayoutOptions.find((item) => item.value === workspace.readingLayout)!.label);
    const widths = [
        { value: "fit", label: "맞춤", width: "100%" },
        { value: "desktop", label: "PC", width: "960px" },
        { value: "mobile", label: "모바일", width: "390px" },
    ] as const;
    const selectedWidth = $derived(widths.find((item) => item.value === previewWidth)!);

    const renderStatusLabel = $derived(
        workspace.isRendering
            ? "업데이트 중"
            : workspace.previewError
              ? "업데이트 실패"
              : "업데이트 완료",
    );

    $effect(() => {
        if (hidden || !previewSurface || !workspace.canCopySource) return;
        const surface = previewSurface;
        void tick().then(() => {
            if (!hidden && previewSurface === surface && surface.firstChild) workspace.finishFirstPreviewMeasure();
        });
    });

    async function copyPng() {
        const surface = previewSurface;
        const article = workspace.previewArticle;
        if (!surface || !article) return;
        const source = { article, width: previewWidth };
        pngResult = undefined;
        try {
            const feedback = await workspace.copyPreviewPng(() => renderPreviewPng(surface));
            if (feedback) pngResult = { ...source, feedback };
        } catch (error) {
            pngResult = { ...source, feedback: error instanceof PreviewPngSizeError ? "too-large" : "error" };
            if (error instanceof PreviewPngSizeError && article === workspace.previewArticle && source.width === previewWidth) {
                splitSource = { article, mode: previewWidth, width: Math.ceil(surface.getBoundingClientRect().width) };
            }
        }
    }

    function togglePngSplit() {
        if (pngSplit) {
            splitSource = undefined;
        } else if (previewSurface && workspace.previewArticle) {
            splitSource = { article: workspace.previewArticle, mode: previewWidth, width: Math.ceil(previewSurface.getBoundingClientRect().width) };
        }
    }

    function downloadPng() {
        if (pngDownload && workspace.canCopySource) downloadBlobFile("dc-code-paste.png", pngDownload);
    }

    function showPublishedArticle() {
        comparing = reviewing = false;
        workspace.previewMode = "rendered";
        publishing = true;
    }
</script>

<div class="canvas-view" hidden={hidden}>
    <div class="preview-head">
        <div class="preview-status">
            {#if workspace.isRendering}
                <span class="spin-icon"><Loader2 size={16} /></span>
            {:else if !workspace.previewError}
                <Check size={16} aria-hidden="true" />
            {/if}
            <span class="preview-status-label" role="status">{renderStatusLabel}</span>
        </div>

        <div class="preview-tools">
            {#if workspace.previewMode === "rendered" && !showPublication}
                <button class="ui-btn ui-btn--outline" type="button" aria-expanded={comparing} aria-controls="reading-layout-comparison" onclick={() => { comparing = !comparing; if (comparing) reviewing = false; }} bind:this={comparisonToggle}>
                    {comparing ? "비교 닫기" : "배치 비교"}
                </button>
                <button class="ui-btn ui-btn--outline" type="button" aria-expanded={reviewing} aria-controls="emphasis-review" disabled={workspace.editorMountState !== "ready"} onclick={() => { reviewing = !reviewing; if (reviewing) comparing = false; }}>
                    {reviewing ? "강조 점검 닫기" : "강조 점검"}
                </button>
                {#if !reviewing}
                <div class="ui-segmented" role="group" aria-label="미리보기 폭">
                    {#each widths as item (item.value)}
                        <button type="button" class:is-active={previewWidth === item.value} aria-pressed={previewWidth === item.value} title={item.value === "fit" ? "작업 영역에 맞춤" : `${item.label} ${item.width} 폭으로 확인`} onclick={() => (previewWidth = item.value)}>
                            {#if item.value === "desktop"}<Monitor size={14} aria-hidden="true" />{:else if item.value === "mobile"}<Smartphone size={14} aria-hidden="true" />{/if}
                            {item.label}
                        </button>
                    {/each}
                </div>
                {/if}
            {/if}
            <span class="status-pill" aria-label="현재 복붙 구조">DC 테이블</span>
            <span class="status-pill" aria-label="현재 글 배경">{workspace.documentThemeLabel}</span>
            <span class="status-pill" aria-label="현재 읽기 배치">{layoutLabel}</span>
            <div class="ui-segmented" aria-label="미리보기 형식">
                <button
                    class:is-active={workspace.previewMode === "rendered" && !showPublication}
                    type="button"
                    aria-pressed={workspace.previewMode === "rendered" && !showPublication}
                    onclick={() => { publishing = false; workspace.previewMode = "rendered"; }}
                >
                    미리보기
                </button>
                <button
                    class:is-active={showPublication}
                    type="button"
                    aria-pressed={showPublication}
                    onclick={showPublishedArticle}
                >
                    게시 화면
                </button>
                <button
                    class:is-active={workspace.previewMode === "source"}
                    type="button"
                    aria-pressed={workspace.previewMode === "source"}
                    onclick={() => { publishing = false; workspace.previewMode = "source"; }}
                >
                    HTML
                </button>
            </div>
            {#if workspace.previewMode === "source"}
                <button
                    class="ui-btn ui-btn--primary"
                    type="button"
                    onclick={workspace.copySourceHtml}
                    data-copy-trigger="source"
                    disabled={!workspace.canCopySource}
                >
                    {#if workspace.activeCopyChannel === "source"}
                        <span class="spin-icon"><Loader2 size={15} aria-hidden="true" /></span>
                    {:else if workspace.sourceCopyState === "copied"}
                        <Check size={15} aria-hidden="true" />
                    {:else}
                        <Clipboard size={15} aria-hidden="true" />
                    {/if}
                    <span>{workspace.sourceCopyLabel}</span>
                </button>
            {:else if !comparing && !reviewing && !showPublication}
                <button
                    class="ui-btn ui-btn--outline"
                    type="button"
                    disabled={!previewSurface || !workspace.canCopySource || workspace.isCopyDisabled}
                    aria-busy={pngBusy}
                    onclick={copyPng}
                >
                    {#if pngBusy}
                        <span class="spin-icon"><Loader2 size={15} aria-hidden="true" /></span>
                    {:else}
                        <Image size={15} aria-hidden="true" />
                    {/if}
                    {pngBusy ? "PNG 생성 중" : "PNG 복사"}
                </button>
                <button class="ui-btn ui-btn--outline" type="button" aria-expanded={Boolean(pngSplit)} disabled={!previewSurface || !workspace.canCopySource} onclick={togglePngSplit}>
                    PNG 분할 다운로드
                </button>
                {#if pngDownload}
                    <button class="ui-btn ui-btn--outline" type="button" disabled={!workspace.canCopySource} onclick={downloadPng}>
                        PNG 다운로드
                    </button>
                {/if}
            {/if}
            <button id="publish-roundtrip-compare" class="ui-btn ui-btn--outline" type="button" disabled={!workspace.lastCopiedOutput} onclick={() => workspace.openCopiedOutput("returned")}>
                붙여넣기 비교
            </button>
            <span class="preview-size" title="HTML 원문의 UTF-8 기준 용량">{workspace.isRendering ? "HTML 생성 중" : `HTML ${workspace.htmlSize}`}</span>
        </div>
    </div>

    {#if workspace.previewError}
        <div class="canvas-notice is-error" role="alert">
            <span>{workspace.previewError}</span>
            <button class="ui-btn ui-btn--outline" type="button" onclick={workspace.retryPreview}>
                다시 시도
            </button>
        </div>
    {/if}

    {#if workspace.previewMode === "rendered" && !comparing && !reviewing && !showPublication && workspace.canCopySource}
        {#if pngFeedback === "copied"}
            <p class="canvas-notice" role="status">PNG 이미지를 복사했습니다.</p>
        {:else if pngDownload}
            <p class="canvas-notice" role="status">클립보드에 이미지를 복사할 수 없습니다. PNG를 다운로드할 수 있습니다.</p>
        {:else if pngFeedback === "too-large" || pngFeedback === "error"}
            <p class="canvas-notice is-error" role="alert">
                {pngFeedback === "too-large" ? "글이 길어 한 장의 PNG로 만들 수 없습니다. 분할 다운로드에서 구간을 선택해 주세요." : "PNG 이미지를 만들지 못했습니다. 다시 시도해 주세요."}
            </p>
        {/if}
    {/if}

    {#if !hidden && pngSplit?.width && !workspace.isRendering && workspace.previewMode === "rendered" && !comparing && !reviewing && !showPublication}
        <div class="png-split-panel">
            <PngDownloadParts article={pngSplit.article} width={pngSplit.width} filename="dc-code-paste" />
        </div>
    {/if}

    <div class="canvas-scroll">
        {#if workspace.previewMode === "rendered"}
            {#if showPublication}
                {#if !hidden && workspace.previewArticle && !workspace.isRendering && !workspace.previewError}
                    {#await import("./PublicationPreview.svelte")}
                        <p class="canvas-notice" role="status">게시 화면을 여는 중</p>
                    {:then { default: PublicationPreview }}
                        <PublicationPreview
                            article={workspace.previewArticle}
                            device={publicationDevice ?? (previewWidth === "mobile" ? "mobile" : "desktop")}
                            tone={publicationTone}
                            ondevice={(device) => publicationDevice = device}
                            ontone={(tone) => publicationTone = tone}
                        />
                    {:catch}
                        <p class="canvas-notice is-error" role="alert">게시 화면을 열지 못했어요.</p>
                    {/await}
                {:else if !hidden && !workspace.previewError}
                    <p class="canvas-notice" role="status">게시 본문을 만드는 중</p>
                {/if}
            {:else if reviewing}
                {#await import("./EmphasisReview.svelte")}
                    <p class="canvas-notice" role="status">강조 점검을 여는 중</p>
                {:then { default: EmphasisReview }}
                    <EmphasisReview onNavigate={onEmphasisNavigate} />
                {:catch}
                    <p class="canvas-notice is-error" role="alert">강조 점검을 열지 못했습니다.</p>
                {/await}
            {:else if comparing && !hidden}
                {#await import("./ReadingLayoutComparison.svelte")}
                    <p class="canvas-notice" role="status">배치 비교를 여는 중</p>
                {:then { default: ReadingLayoutComparison }}
                    <ReadingLayoutComparison width={selectedWidth.width} onapply={() => { comparing = false; comparisonToggle?.focus(); }} />
                {:catch}
                    <p class="canvas-notice is-error" role="alert">배치 비교를 열지 못했습니다.</p>
                {/await}
            {:else}
            <div class="preview-stage">
                <p class="preview-width-note">{previewWidth === "fit" ? "작업 영역에 맞춤" : `${selectedWidth.label} · ${selectedWidth.width} · 좁은 화면에서는 가로로 스크롤하세요`}</p>
            <div
                class="preview-surface"
                class:preview-surface-dark={workspace.documentTheme === "darkEditorial"}
                style:width={selectedWidth.width}
                bind:this={previewSurface}
                use:mountPreviewArticle={workspace.previewArticle}
            ></div>
            </div>
            {/if}
        {:else}
            <textarea
                class="html-source"
                readonly
                disabled={workspace.isRendering}
                spellcheck="false"
                aria-busy={workspace.isRendering}
                aria-label={workspace.isRendering ? "HTML 원문 생성 중" : workspace.previewError ? "이전 미리보기 HTML 원문" : "복사용 HTML 원문"}
                placeholder={workspace.isRendering ? "글에 맞는 HTML 원문을 만드는 중입니다." : ""}
                value={workspace.isRendering ? "" : workspace.html}
            ></textarea>
        {/if}
    </div>
</div>

<style>
    .png-split-panel { padding: 12px 16px 0; }

    .preview-stage {
        min-height: 100%;
        padding: 16px;
        background: var(--panel-2);
        min-width: 100%;
    }

    .preview-width-note {
        margin: 0 0 10px;
        color: var(--muted);
        font-size: 0.74rem;
    }

    .preview-surface {
        margin: 0 auto;
        padding: 0;
        overflow: auto;
    }

    .html-source:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: -2px;
    }

    .preview-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 10px 16px;
        border-bottom: 1px solid var(--line);
        background: var(--surface);
    }

    .preview-status {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        color: var(--ok);
    }

    .preview-status-label {
        color: var(--muted);
        font-size: 0.8rem;
        font-weight: 600;
    }

    .preview-tools {
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-wrap: wrap;
        min-width: 0;
    }

    .status-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 26px;
        padding: 0 9px;
        border: 1px solid var(--line);
        border-radius: 999px;
        background: var(--panel-2);
        color: var(--muted);
        font-size: 0.74rem;
        font-weight: 650;
        white-space: nowrap;
    }

    .preview-size {
        color: var(--faint);
        font-size: 0.74rem;
        font-weight: 600;
        white-space: nowrap;
    }

    .canvas-notice {
        display: flex;
        align-items: center;
        gap: 10px;
        margin: 12px 16px 0;
        padding: 10px 12px;
        border: 1px solid var(--line);
        border-radius: var(--radius);
        background: var(--panel-2);
        font-size: 0.82rem;
    }

    .canvas-notice.is-error {
        border-color: #fecaca;
        background: #fef2f2;
        color: #991b1b;
    }
</style>
