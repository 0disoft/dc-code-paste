<script lang="ts">
    import { getContext } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const disabled = $derived(workspace.aiCandidateBusy || workspace.markdownApplying || workspace.draftSwitching);
</script>

<section id="ai-candidate-review" class="candidate-review" aria-label="AI 원고 비교">
    <h2>AI 원고 비교</h2>
    <div class="candidate-sides">
        <div>
            <h3>미적용 Markdown</h3>
            <textarea readonly aria-label="미적용 Markdown 원문" placeholder="원고 없음" value={workspace.markdownDraft}></textarea>
        </div>
        <div>
            <h3>AI 원고 후보</h3>
            <textarea readonly aria-label="AI 원고 후보 원문" value={workspace.aiCandidate}></textarea>
        </div>
    </div>
    <div class="ui-inline-group" aria-busy={workspace.aiCandidateBusy}>
        <button class="ui-btn ui-btn--primary" type="button" {disabled} onclick={() => workspace.reviewAiCandidate("new")}>새 초안으로 열기</button>
        <button class="ui-btn ui-btn--outline" type="button" {disabled} onclick={() => workspace.reviewAiCandidate("replace")}>기존 원고 대신 검토</button>
        <button class="ui-btn ui-btn--outline" type="button" {disabled} onclick={workspace.discardAiCandidate}>후보 지우기</button>
    </div>
    <p class="ui-hint">새 초안으로 열면 기존 원고와 후보가 원래 초안에 남습니다.</p>
    {#if workspace.aiCandidateError}<p role="alert" class="candidate-error">{workspace.aiCandidateError}</p>{/if}
</section>

<style>
    .candidate-review { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
    .candidate-sides { display: grid; gap: 8px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    h2, h3, p { margin: 0; }
    h2 { font-size: 1rem; }
    h3 { font-size: 0.85rem; margin-bottom: 4px; }
    textarea { display: block; width: 100%; height: 115px; padding: 8px; resize: vertical; border: 1px solid var(--line); border-radius: 6px; background: var(--panel-2); color: var(--text); font-family: ui-monospace, monospace; }
    .candidate-error { color: var(--danger); }
    @media (max-width: 580px) { .candidate-sides { grid-template-columns: minmax(0, 1fr); } }
</style>
