<script lang="ts">
    import { getContext } from "svelte";
    import { exportDocumentToPlainText } from "#lib/dc/export-plain-text.ts";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import type { DraftPreferences } from "#lib/editor/draft-storage.ts";
    import type { DraftConflictAction, DraftConflictReview } from "#lib/state/draft-persistence.ts";

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const preferenceLabels = {
        language: "코드 언어",
        theme: "코드 테마",
        bodyFontFamily: "본문 글꼴",
        bodyFontSize: "본문 크기",
        selectionFontFamily: "선택 글꼴",
        selectionFontSize: "선택 글자 크기",
        codeFontSize: "코드 크기",
        showLineNumbers: "줄 번호",
        documentTheme: "글 테마",
        readingLayout: "읽기 배치",
        structure: "내보내기 구조",
    } satisfies Record<keyof DraftPreferences, string>;
    const keys = Object.keys(preferenceLabels) as (keyof DraftPreferences)[];
    let dialog: HTMLDialogElement;
    let trigger: HTMLButtonElement;
    let review = $state.raw<DraftConflictReview>();
    let bodies = $state.raw({ local: "", other: "" });
    let reading = $state(false);
    let applying = $state(false);
    let outdated = $state(false);
    let error = $state("");
    let turn = 0;
    const comparedPreferences = $derived.by(() => {
        if (!review?.other) return [];
        const { local, other } = review;
        return keys.map((key) => ({
            key,
            label: preferenceLabels[key],
            local: preferenceValue(local.preferences[key]),
            other: preferenceValue(other.preferences[key]),
        })).filter((values) => values.local !== values.other);
    });
    const sameBody = $derived(review?.other && JSON.stringify(review.local.document) === JSON.stringify(review.other.document));
    const sameMarkdown = $derived(review?.other && (review.local.markdownDraft ?? "") === (review.other.markdownDraft ?? ""));

    function preferenceValue(value: DraftPreferences[keyof DraftPreferences]) {
        if (typeof value === "boolean") return value ? "켜짐" : "꺼짐";
        if (value === "cleanEditorial") return "깔끔한 글";
        if (value === "darkEditorial") return "어두운 글";
        if (value === "lightEditorial") return "밝은 글";
        if (value === "dcTable") return "DC 테이블";
        return value ?? "기본값";
    }

    async function refresh() {
        const request = ++turn;
        reading = true;
        review = undefined;
        outdated = false;
        error = "";
        try {
            const next = await workspace.readDraftConflictReview();
            if (request !== turn) return;
            bodies = {
                local: exportDocumentToPlainText(next.local.document),
                other: next.other ? exportDocumentToPlainText(next.other.document) : "",
            };
            review = next;
        } catch (cause) {
            if (request === turn) error = cause instanceof Error ? cause.message : "충돌본을 읽지 못했습니다.";
        } finally {
            if (request === turn) reading = false;
        }
    }

    function open() {
        if (!dialog.open) dialog.showModal();
        void refresh();
    }

    function close() {
        turn++;
        reading = false;
        review = undefined;
        trigger?.focus({ preventScroll: true });
    }

    async function apply(action: DraftConflictAction) {
        if (!review || applying || outdated) return;
        applying = true;
        try {
            const message = await workspace.resolveDraftConflict(action, review.token);
            if (message) {
                error = message;
                outdated = true;
            } else if (dialog?.open) dialog.close();
        } finally {
            applying = false;
        }
    }
</script>

<button class="ui-btn ui-btn--outline" type="button" bind:this={trigger} onclick={open}>저장 충돌 비교</button>
<dialog class="conflict-dialog" bind:this={dialog} aria-labelledby="draft-conflict-title"
    oncancel={(event) => { if (applying) event.preventDefault(); }}
    onclose={close} onkeydown={(event) => event.stopPropagation()}>
    <header>
        <h2 id="draft-conflict-title">저장 충돌 비교</h2>
        <button class="ui-btn ui-btn--outline" type="button" disabled={applying} onclick={() => dialog.close()}>닫기</button>
    </header>
    {#if reading}<p class="ui-hint" role="status">두 편집본을 읽는 중입니다.</p>{/if}
    {#if error}<p class="ui-hint is-error" role="alert">{error}</p>{/if}
    {#if !reading && (!review || outdated)}
        <button class="ui-btn ui-btn--outline" type="button" disabled={applying} onclick={refresh}>최신본 다시 비교</button>
    {/if}
    {#if review}
        <p class="ui-hint">다른 탭 저장본 · 리비전 {review.token.revision}{review.archived ? " · 보관됨" : ""}</p>
        {#if review.other}
        <section aria-label="본문 비교">
            <h3>본문</h3>
            {#if sameBody}<p class="ui-hint">본문이 같습니다.</p>
            {:else if bodies.local === bodies.other}<p class="ui-hint">본문의 보이는 글자는 같아요. 편집 정보에 차이가 있습니다.</p>{/if}
            <div class="sides">
                <div><h4>내 편집본</h4><pre>{bodies.local || "빈 글"}</pre></div>
                <div><h4>다른 탭 저장본</h4><pre>{bodies.other || "빈 글"}</pre></div>
            </div>
        </section>
        <section aria-label="글 설정 비교">
            <h3>글 설정</h3>
            {#if comparedPreferences.length}
                <table>
                    <thead><tr><th scope="col">설정</th><th scope="col">내 편집본</th><th scope="col">다른 탭 저장본</th></tr></thead>
                    <tbody>
                        {#each comparedPreferences as row (row.key)}
                            <tr><th scope="row">{row.label}</th><td>{row.local}</td><td>{row.other}</td></tr>
                        {/each}
                    </tbody>
                </table>
            {:else}<p class="ui-hint">글 설정이 같습니다.</p>{/if}
        </section>
        <section aria-label="미적용 Markdown 비교">
            <h3>미적용 Markdown</h3>
            {#if sameMarkdown}<p class="ui-hint">미적용 Markdown이 같습니다.</p>{/if}
            <div class="sides">
                <div><h4>내 편집본</h4><pre>{review.local.markdownDraft || "미적용 원고 없음"}</pre></div>
                <div><h4>다른 탭 저장본</h4><pre>{review.other.markdownDraft || "미적용 원고 없음"}</pre></div>
            </div>
            {#if review.local.aiCandidate || review.other.aiCandidate}
                <h3>AI 원고 후보</h3>
                <div class="sides">
                    <div><h4>내 편집본</h4><pre>{review.local.aiCandidate || "후보 없음"}</pre></div>
                    <div><h4>다른 탭 저장본</h4><pre>{review.other.aiCandidate || "후보 없음"}</pre></div>
                </div>
            {/if}
        </section>
        {:else}
            <p class="ui-hint" role="status">다른 탭의 글을 읽을 수 없습니다. 내 편집본을 새 초안으로 저장할 수 있습니다.</p>
        {/if}
        {#if review.archived}<p class="ui-hint">다른 탭에서 이 글을 보관했습니다. 내 편집본을 새 초안으로 저장할 수 있습니다.</p>{/if}
        <div class="ui-inline-group actions">
            <button class="ui-btn ui-btn--outline" type="button" disabled={applying || outdated || review.archived || !review.other} onclick={() => apply("load")}>다른 탭 초안 불러오기</button>
            <button class="ui-btn ui-btn--outline" type="button" disabled={applying || outdated || review.archived || !review.other} onclick={() => apply("overwrite")}>이 탭 내용으로 저장</button>
            <button class="ui-btn ui-btn--primary" type="button" disabled={applying || outdated} onclick={() => apply("split")}>내 글을 새 초안으로 저장</button>
        </div>
    {/if}
</dialog>

<style>
    dialog {
        width: min(850px, calc(100% - 24px));
        max-height: calc(100dvh - 32px);
        padding: 16px;
        overflow: auto;
        border: 1px solid var(--line);
        border-radius: 10px;
        background: var(--panel);
        color: var(--text);
    }
    dialog::backdrop { background: rgb(0 0 0 / .55); }
    header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    h2, h3, h4 { margin: 0; }
    h2 { font-size: 1.2rem; }
    h3 { font-size: 1rem; }
    h4 { font-size: .85rem; }
    section { display: grid; gap: 6px; margin: 12px 0; }
    .sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    pre { margin: 4px 0 0; max-height: 200px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--panel-2); border: 1px solid var(--line); border-radius: 6px; padding: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: .85rem; overflow-wrap: anywhere; }
    :is(th, td) { padding: 4px; border-bottom: 1px solid var(--line); text-align: left; }
    .actions { margin-top: 12px; }
    @media (max-width: 600px) { .sides { grid-template-columns: minmax(0, 1fr); } }
</style>
