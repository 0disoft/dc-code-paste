<script lang="ts">
    import { getContext, tick, untrack } from "svelte";
    import X from "@lucide/svelte/icons/x";
    import { downloadTextFile } from "#lib/dc/download-file.ts";
    import type { MarkdownExport, MarkdownExportLoss } from "#lib/dc/export-markdown.ts";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";

    let { open = $bindable() }: { open: boolean } = $props();
    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const descriptions: Record<MarkdownExportLoss, string> = {
        appearance: "일부 글자 서식과 블록 스타일이 빠집니다.",
        privateWriting: "비공개 독서 메모, 글의 목적, 생각 조각과 문장 연결이 빠집니다.",
        markdownInput: "본문에 적용하지 않은 Markdown 입력 내용이 빠집니다.",
        sourceAnnotations: "출처는 일반 링크로 남으며 인용 메모와 문장 연결 정보가 빠집니다.",
        editorialBlocks: "일부 편집 블록은 제목, 본문 또는 링크로 변환됩니다.",
        tableLayout: "표 캡션, 병합 셀과 제목 행은 일반 Markdown 표에 맞춰 변환됩니다.",
        listLayout: "일부 목록 배치가 일반 Markdown 목록과 본문으로 변환됩니다.",
    };
    let dialog = $state<HTMLDialogElement>();
    let output = $state<MarkdownExport>();
    let error = $state("");

    $effect(() => {
        if (!dialog) return;
        if (!open) {
            if (dialog.open) dialog.close();
            return;
        }

        dialog.showModal();
        output = undefined;
        error = "";
        const snapshot = untrack(() => ({
            document: workspace.documentJson,
            hasMarkdownInput: Boolean(workspace.markdownDraft.trim() || workspace.aiCandidate),
        }));
        let active = true;
        void import("#lib/dc/export-markdown.ts").then(({ exportDocumentToMarkdown }) => {
            if (active) output = exportDocumentToMarkdown(snapshot.document, snapshot.hasMarkdownInput);
        }).catch(() => {
            if (active) error = "Markdown을 만들지 못했습니다. 창을 닫고 다시 열어 주세요.";
        });
        return () => { active = false; };
    });

    async function restoreFocus() {
        open = false;
        await tick();
        document.querySelector<HTMLButtonElement>('[aria-label="더보기 메뉴"]')?.focus({ preventScroll: true });
    }

    function download() {
        if (!output?.markdown) return;
        try {
            const timestamp = new Date().toISOString().replaceAll(":", "-");
            downloadTextFile("dc-code-paste-" + timestamp + ".md", output.markdown, "text/markdown;charset=utf-8");
            error = "";
        } catch {
            error = "파일을 저장하지 못했습니다. 미리보기에서 Markdown을 복사할 수 있습니다.";
        }
    }
</script>

<dialog bind:this={dialog} aria-labelledby="markdown-export-title" oncancel={() => { open = false; }}
    onclose={restoreFocus} onkeydown={(event) => event.stopPropagation()}>
    <div class="dialog-body">
        <header>
            <h2 id="markdown-export-title">Markdown 내보내기</h2>
            <button class="ui-btn ui-btn--icon ui-btn--outline" type="button" aria-label="Markdown 내보내기 닫기" onclick={() => { open = false; }}>
                <X size={18} aria-hidden="true" />
            </button>
        </header>
        {#if error}<p role="alert">{error}</p>{/if}
        {#if output}
            <ul aria-label="Markdown 파일에서 달라지는 내용">
                <li>글 전체의 테마, 색상과 여백 설정이 빠집니다.</li>
                {#each output.losses as loss (loss)}<li>{descriptions[loss]}</li>{/each}
            </ul>
            {#if output.markdown}
                <textarea aria-label="Markdown 내보내기 미리보기" value={output.markdown} readonly spellcheck="false"></textarea>
                <footer><button class="ui-btn ui-btn--primary" type="button" onclick={download}>Markdown 파일 저장</button></footer>
            {:else}
                <p role="status">내보낼 본문이 없습니다.</p>
            {/if}
        {:else if !error}
            <p role="status">Markdown 미리보기를 만드는 중입니다.</p>
        {/if}
    </div>
</dialog>

<style>
    dialog { width: min(720px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; border: 1px solid var(--line); border-radius: var(--radius-lg); background: var(--surface); color: var(--text); }
    dialog::backdrop { background: rgb(0 0 0 / 45%); }
    .dialog-body { display: grid; gap: 14px; padding: 18px; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    h2 { font-size: 1.1rem; }
    h2, p, ul { margin: 0; }
    ul { padding-inline-start: 20px; font-size: 0.85rem; color: var(--muted); }
    textarea { display: block; width: 100%; min-height: 160px; height: min(36dvh, 320px); padding: 10px; resize: vertical; color: inherit; background: var(--surface); border: 1px solid var(--line); border-radius: 8px; font-family: monospace; font-size: 0.85rem; }
    footer { display: flex; justify-content: flex-end; }
</style>
