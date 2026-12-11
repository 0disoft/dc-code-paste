<script lang="ts">
    import { getContext, onDestroy, tick } from "svelte";
    import { DOMSerializer } from "@tiptap/pm/model";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import type { MarkdownApplyMode } from "#lib/editor/markdown-import-validation.ts";
    import type { MarkdownDiagnostic, MarkdownDiagnosticLocation } from "#lib/editor/markdown-import.ts";
    import { maxDraftFileBytes } from "#lib/editor/draft-file.ts";
    import FileText from "@lucide/svelte/icons/file-text";
    import FolderOpen from "@lucide/svelte/icons/folder-open";
    import Trash2 from "@lucide/svelte/icons/trash";
    import X from "@lucide/svelte/icons/x";

    let { onclose, onapplied }: { onclose: () => void; onapplied: (mode: MarkdownApplyMode) => void } = $props();
    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const review = $derived(workspace.markdownReview);
    const diagnostics = $derived([...(review?.entries ?? [])].sort(
        (a, b) => Number(b.diagnostic.severity === "error") - Number(a.diagnostic.severity === "error"),
    ));
    let source = $state<HTMLTextAreaElement>();
    let fileInput: HTMLInputElement;
    let preview = $state<HTMLElement>();
    let heading = $state<HTMLHeadingElement>();
    let showAllDiagnostics = $state(false);
    let fileReadTurn = 0;
    let readingFile = $state(false);
    let fileName = $state("");
    let fileError = $state("");

    onDestroy(() => {
        fileReadTurn += 1;
    });

    $effect(() => {
        const outline = review?.document;
        if (preview && outline) {
            preview.replaceChildren(DOMSerializer.fromSchema(outline.type.schema).serializeFragment(outline.content));
        }
    });

    async function prepare() {
        showAllDiagnostics = false;
        workspace.prepareMarkdownReview();
        await tick();
        heading?.focus();
    }

    function reviewSource() {
        cancelFileRead();
        void prepare();
    }

    async function apply(mode: MarkdownApplyMode) {
        cancelFileRead();
        if (await workspace.applyMarkdownReview(mode)) onapplied(mode);
    }

    function cancelFileRead() {
        fileReadTurn += 1;
        readingFile = false;
    }

    function resetFileState() {
        cancelFileRead();
        fileName = "";
        fileError = "";
    }

    function editSource() {
        resetFileState();
        workspace.resetMarkdownImportState();
    }

    function clearSource() {
        resetFileState();
        workspace.clearMarkdownDraft();
    }

    async function openFile(event: Event & { currentTarget: HTMLInputElement }) {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = "";
        if (!file || workspace.markdownApplying) return;
        const turn = ++fileReadTurn;
        const version = workspace.documentReplacementVersion;
        const draft = workspace.activeDraftId;
        const original = workspace.markdownDraft;
        const isCurrent = () => turn === fileReadTurn &&
            version === workspace.documentReplacementVersion &&
            draft === workspace.activeDraftId && original === workspace.markdownDraft &&
            !workspace.markdownApplying;
        fileError = "";
        readingFile = true;
        try {
            if (file.size > maxDraftFileBytes) {
                fileError = "8MB 이하의 Markdown 파일을 선택해 주세요.";
                return;
            }
            const bytes = await file.arrayBuffer();
            if (!isCurrent()) return;
            let text: string;
            try {
                text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
            } catch {
                fileError = "UTF-8로 저장된 Markdown 파일을 선택해 주세요.";
                return;
            }
            workspace.markdownDraft = text.replace(/\r\n?/g, "\n");
            fileName = file.name;
            await prepare();
        } catch {
            if (isCurrent()) fileError = "Markdown 파일을 열 수 없습니다.";
        } finally {
            if (turn === fileReadTurn) readingFile = false;
        }
    }

    function selectDiagnostic(diagnostic: MarkdownDiagnostic, location: MarkdownDiagnosticLocation) {
        if (!source) return;
        const lines = source.value.split("\n");
        const start = lines.slice(0, diagnostic.line - 1).reduce((length, text) => length + text.length + 1, 0);
        const length = lines.slice(diagnostic.line - 1, location.endLine).join("\n").length;
        source.focus();
        source.setSelectionRange(start, start + length);
        const target = preview?.children[location.blockIndex];
        if (!preview || !target) return;
        preview.querySelector("[data-markdown-diagnostic-target]")?.removeAttribute("data-markdown-diagnostic-target");
        target.setAttribute("data-markdown-diagnostic-target", "");
        preview.scrollTop += target.getBoundingClientRect().top - preview.getBoundingClientRect().top - 10;
    }
</script>

<section id="markdown-panel" class="markdown-panel" aria-label="Markdown 가져오기">
    <textarea
        class="markdown-input"
        bind:value={workspace.markdownDraft}
        bind:this={source}
        aria-label="Markdown 원문"
        readonly={workspace.markdownApplying}
        spellcheck="false"
        placeholder={`# 제목\n\n본문과 [링크](https://example.com)\n\n\`\`\`cpp\nint main() {}\n\`\`\``}
        oninput={editSource}
    ></textarea>
    <input
        type="file"
        accept=".md,.markdown,text/markdown"
        bind:this={fileInput}
        onchange={openFile}
        data-testid="markdown-file-input"
        hidden
    />
    <div class="markdown-actions">
        <button
            class="markdown-import-button"
            type="button"
            aria-label="Markdown 검토하기"
            disabled={workspace.markdownApplying}
            onclick={reviewSource}
        >
            <FileText size={16} />
            <span>검토하기</span>
        </button>
        <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.markdownApplying} onclick={() => fileInput.click()}>
            <FolderOpen size={15} />
            <span>Markdown 파일 열기</span>
        </button>
        <button
            class="markdown-clear-button"
            type="button"
            aria-label="Markdown 비우기"
            disabled={workspace.markdownApplying}
            onclick={clearSource}
        >
            <Trash2 size={15} />
            <span>비우기</span>
        </button>
        <button
            class="markdown-clear-button"
            type="button"
            aria-label="Markdown 닫기"
            disabled={workspace.markdownApplying}
            onclick={onclose}
        >
            <X size={15} />
            <span>닫기</span>
        </button>
    </div>
    {#if readingFile}
        <p class="markdown-file-status" role="status">Markdown 파일 읽는 중</p>
    {:else if fileName}
        <p class="markdown-file-status">{fileName}</p>
    {/if}
    {#if fileError}<p class="markdown-error" role="alert">{fileError}</p>{/if}
    {#if workspace.markdownImportError}<p class="markdown-error" role="alert">{workspace.markdownImportError}</p>{/if}
    {#if review}
        <section class="markdown-review" aria-labelledby="markdown-review-heading">
            <h2 id="markdown-review-heading" tabindex="-1" bind:this={heading}>가져오기 검토</h2>
            {#if diagnostics.length}
                <ul class="markdown-diagnostics" aria-label="Markdown 진단">
                    {#each (showAllDiagnostics ? diagnostics : diagnostics.slice(0, 8)) as { diagnostic, location }}
                        <li class:markdown-error={diagnostic.severity === "error"}>
                            <button
                                type="button"
                                class="diagnostic-line"
                                disabled={workspace.markdownApplying}
                                onclick={() => selectDiagnostic(diagnostic, location)}
                            >{diagnostic.line === location.endLine ? diagnostic.line : `${diagnostic.line}–${location.endLine}`}행</button>
                            <span>{diagnostic.message}</span>
                        </li>
                    {/each}
                </ul>
                {#if diagnostics.length > 8}
                    <button class="ui-btn ui-btn--outline" type="button" onclick={() => (showAllDiagnostics = !showAllDiagnostics)}>{showAllDiagnostics ? "접기" : `진단 ${diagnostics.length}개 모두 보기`}</button>
                {/if}
                {#if !review.document && !workspace.markdownImportError}<p class="markdown-error" role="alert">원문을 고친 뒤 다시 검토해 주세요.</p>{/if}
            {/if}
            {#if review.document}
                <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need access to the scrollable preview) -->
                <div class="markdown-preview" role="region" aria-label="가져올 문서 미리보기" tabindex="0" bind:this={preview}></div>
                <div class="markdown-actions" role="group" aria-label="Markdown 적용 위치">
                    <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.markdownApplying} onclick={() => apply("replace")}>현재 글 교체</button>
                    <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.markdownApplying} onclick={() => apply("append")}>끝에 추가</button>
                    <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.markdownApplying || !workspace.activeDraftId} onclick={() => apply("new")}>새 초안으로 열기</button>
                    {#if workspace.markdownApplying}<span role="status">저장 중</span>{/if}
                </div>
            {/if}
        </section>
    {/if}
</section>

<style>
    .markdown-panel {
        display: grid;
        gap: 10px;
        margin-bottom: 0;
        padding: 10px;
        border: 1px solid var(--line);
        border-radius: 8px;
        background: color-mix(in oklch, var(--panel) 88%, transparent);
    }

    .markdown-input {
        width: 100%;
        min-height: 220px;
        resize: vertical;
        border: 1px solid var(--line);
        border-radius: 7px;
        background: oklch(15.78% 0.014 257.58);
        color: oklch(92.14% 0.017 247.64);
        padding: 12px;
        font-family:
            Cascadia Mono,
            D2Coding,
            나눔고딕코딩,
            Noto Sans Mono CJK,
            JetBrains Mono,
            Fira Code,
            Hack,
            Source Code Pro,
            IBM Plex Mono,
            Roboto Mono,
            Consolas,
            Menlo,
            Monaco,
            monospace;
        font-size: 13px;
        line-height: 1.6;
        outline: none;
    }

    .markdown-input:focus {
        border-color: var(--accent);
    }

    .markdown-actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
    }

    .markdown-import-button,
    .markdown-clear-button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 34px;
        border: 1px solid var(--line);
        border-radius: 7px;
        background: var(--panel-2);
        color: var(--text);
        font-weight: 850;
        cursor: pointer;
        white-space: nowrap;
    }

    .markdown-import-button {
        border-color: color-mix(in oklch, var(--accent) 66%, var(--line));
        background: color-mix(in oklch, var(--accent) 18%, var(--panel-2));
        color: var(--accent);
    }

    .markdown-clear-button:hover {
        color: var(--danger);
    }

    .markdown-import-button:disabled {
        cursor: not-allowed;
        opacity: 0.48;
    }

    .markdown-review { display: grid; gap: 8px; min-width: 0; }
    h2 { margin: 0; font-size: 1rem; }
    .markdown-error { color: var(--danger); margin: 0; }
    .markdown-file-status { color: var(--muted); margin: 0; overflow-wrap: anywhere; }
    .markdown-diagnostics { display: grid; gap: 4px; list-style: none; margin: 0; padding: 0; font-size: .85rem; }
    .markdown-diagnostics li { display: flex; gap: 8px; align-items: baseline; overflow-wrap: anywhere; }
    .diagnostic-line { background: transparent; color: var(--text); border: 0; text-decoration: underline; white-space: nowrap; cursor: pointer; }
    .markdown-preview { max-height: 240px; overflow: auto; overscroll-behavior: contain; border: 1px solid var(--line); border-radius: 7px; padding: 10px 14px; background: var(--panel); overflow-wrap: anywhere; }
    .markdown-preview :global(pre) { white-space: pre; overflow: auto; padding: 8px; background: var(--panel-2); }
    .markdown-preview :global(blockquote) { margin-inline: 0; padding-inline-start: 12px; border-inline-start: 2px solid var(--line); }
    .markdown-preview :global(table) { border-collapse: collapse; }
    .markdown-preview :global(:is(th, td)) { border: 1px solid var(--line); padding: 3px 6px; }
    .markdown-preview :global([data-markdown-diagnostic-target]) {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
    }
</style>
