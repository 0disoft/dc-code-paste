<script lang="ts">
    import { getContext } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    const open = $derived(workspace.draftList.filter((entry) => !entry.archived));
    const archived = $derived(workspace.draftList.filter((entry) => entry.archived));
    const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "short", timeStyle: "short" });

    function displayDate(value: string) {
        const time = Date.parse(value);
        return Number.isFinite(time) ? date.format(time) : "";
    }
</script>

<section class="draft-collection" aria-label="내 글" aria-busy={workspace.draftSwitching}>
    <div class="collection-heading">
        <h2>내 글</h2>
        <button class="ui-btn ui-btn--outline" type="button" disabled={!workspace.activeDraftId || workspace.draftSwitching} onclick={workspace.createNewDraft}>새 초안</button>
    </div>
    {#if open.length}
        <ul aria-label="편집 중인 글">
            {#each open as entry (entry.id)}
                <li>
                    <button
                        type="button"
                        class="draft-open"
                        aria-current={entry.id === workspace.activeDraftId ? "true" : undefined}
                        disabled={workspace.draftSwitching}
                        onclick={() => workspace.openDraft(entry.id)}
                    >
                        <span>{entry.title}</span>
                        <time datetime={entry.updatedAt}>{displayDate(entry.updatedAt)}</time>
                    </button>
                    <button class="ui-btn ui-btn--outline" type="button" aria-label={`${entry.title} 보관`} disabled={workspace.draftSwitching} onclick={() => workspace.setDraftArchived(entry, true)}>보관</button>
                </li>
            {/each}
        </ul>
    {/if}
    {#if archived.length}
        <details>
            <summary>보관한 글 {archived.length}개</summary>
            <ul aria-label="보관한 글">
                {#each archived as entry (entry.id)}
                    <li>
                        <span class="archived-title">
                            <span>{entry.title}</span>
                            <time datetime={entry.updatedAt}>{displayDate(entry.updatedAt)}</time>
                        </span>
                        <button class="ui-btn ui-btn--outline" type="button" aria-label={`${entry.title} 보관 해제`} disabled={workspace.draftSwitching} onclick={() => workspace.setDraftArchived(entry, false)}>보관 해제</button>
                    </li>
                {/each}
            </ul>
        </details>
    {/if}
</section>

<style>
    .draft-collection { display: grid; gap: 10px; padding: 12px; border-bottom: 1px solid var(--border); min-width: 0; }
    .collection-heading, li { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
    h2 { margin: 0; font-size: .95rem; }
    ul { display: grid; gap: 4px; padding: 0; margin: 0; list-style: none; }
    .draft-open, .archived-title { display: grid; gap: 2px; padding: 6px 8px; min-width: 0; text-align: left; }
    .draft-open { flex: 1; background: transparent; color: inherit; border: 1px solid transparent; border-radius: 6px; cursor: pointer; }
    .draft-open[aria-current="true"] { background: var(--panel-2); border-color: var(--border); font-weight: 600; }
    .draft-open:hover { border-color: var(--accent-strong); }
    .draft-open span, .archived-title span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    time, summary { color: var(--muted); font-size: .75rem; }
    details ul { margin-top: 4px; }
    li .ui-btn { flex-shrink: 0; }
</style>
