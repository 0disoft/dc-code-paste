<script lang="ts">
    import { getContext, onDestroy } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import { backupPresetSignature } from "#lib/editor/workspace-backup.ts";
    import type { BackupContents } from "#lib/editor/workspace-backup.ts";

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);
    type Review = Awaited<ReturnType<WorkspaceState["reviewWorkspaceBackup"]>>;
    type History = Awaited<ReturnType<WorkspaceState["loadBackupHistory"]>>;
    type Choices = { drafts: Map<string, string[]>; presets: Set<string> };
    type DraftChoice = { id: string; title: string; archived: boolean; history?: History; duplicate?: boolean };
    type PresetChoice = { id: string; name: string; duplicate?: boolean };
    const emptyChoices = (): Choices => ({ drafts: new Map(), presets: new Set() });

    let exporting = $state(false);
    let exportChoices = $state.raw(emptyChoices());
    let restoreChoices = $state.raw(emptyChoices());
    let histories = $state.raw(new Map<string, History | "loading" | "error">());
    let review = $state.raw<Review>();
    let input: HTMLInputElement;
    let busy = $state(false);
    let message = $state("");
    let error = $state("");
    let pending: AbortController | undefined;
    onDestroy(() => pending?.abort());

    const exportItems = $derived(workspace.draftList.map((draft) => {
        const history = histories.get(draft.id);
        return { ...draft, history: Array.isArray(history) ? history : undefined };
    }));
    const importItems = $derived(review?.contents.drafts.map((draft) => ({
        id: draft.id,
        title: workspace.draftTitle(draft.snapshot.document),
        archived: draft.archived,
        history: draft.history.map((row) => ({
            id: row.id,
            name: workspace.draftHistoryName(row),
            updatedAt: row.updatedAt,
        })),
        duplicate: review?.draftDuplicates.includes(draft.id),
    })) ?? []);
    const importPresets = $derived(review?.contents.presets.map((preset) => ({
        ...preset,
        duplicate: review?.presetDuplicates.includes(preset.id),
    })) ?? []);
    const selectedNewPresets = $derived(new Set(importPresets
        .filter((item) => restoreChoices.presets.has(item.id) && !item.duplicate)
        .map(backupPresetSignature)).size);
    const hasPresetSpace = $derived(selectedNewPresets === 0 || (review?.presetCapacity ?? -1) >= selectedNewPresets);

    function selectDraft(choices: Choices, draft: DraftChoice, selected: boolean, restoring: boolean) {
        const drafts = new Map(choices.drafts);
        if (selected) drafts.set(draft.id, restoring ? draft.history?.map(({ id }) => id) ?? [] : []);
        else drafts.delete(draft.id);
        update({ ...choices, drafts }, restoring);
    }

    function selectHistory(choices: Choices, draft: string, id: string, selected: boolean, restoring: boolean) {
        const drafts = new Map(choices.drafts);
        const history = new Set(drafts.get(draft));
        if (selected) history.add(id);
        else history.delete(id);
        drafts.set(draft, [...history]);
        update({ ...choices, drafts }, restoring);
    }

    function selectPreset(choices: Choices, id: string, selected: boolean, restoring: boolean) {
        const presets = new Set(choices.presets);
        if (selected) presets.add(id);
        else presets.delete(id);
        update({ ...choices, presets }, restoring);
    }

    function update(choices: Choices, restoring: boolean) {
        if (restoring) restoreChoices = choices;
        else exportChoices = choices;
        error = "";
        message = "";
    }

    async function loadHistory(id: string) {
        if (histories.get(id) === "loading") return;
        histories = new Map(histories).set(id, "loading");
        try {
            const history = await workspace.loadBackupHistory(id);
            histories = new Map(histories).set(id, history);
        } catch {
            histories = new Map(histories).set(id, "error");
        }
    }

    async function run(work: (signal: AbortSignal) => Promise<void>) {
        if (busy) return;
        busy = true;
        message = error = "";
        const request = new AbortController();
        pending = request;
        try {
            await work(request.signal);
        } catch (cause) {
            if (!request.signal.aborted) error = cause instanceof Error ? cause.message : "백업 작업을 완료하지 못했습니다.";
        } finally {
            if (pending === request) pending = undefined;
            busy = false;
        }
    }

    function download() {
        return run(async (signal) => {
            await workspace.exportWorkspaceBackup({
                drafts: [...exportChoices.drafts].map(([id, historyIds]) => ({ id, historyIds })),
                presetIds: [...exportChoices.presets],
            }, signal);
            if (!signal.aborted) message = "선택한 항목의 백업 파일 저장을 시작했습니다.";
        });
    }

    function chooseFile(event: Event) {
        const field = event.currentTarget;
        if (!(field instanceof HTMLInputElement)) return;
        const file = field.files?.[0];
        field.value = "";
        if (!file || busy) return;
        exporting = false;
        review = undefined;
        restoreChoices = emptyChoices();
        return run(async (signal) => {
            const next = await workspace.reviewWorkspaceBackup(file, signal);
            signal.throwIfAborted();
            review = next;
            restoreChoices = {
                drafts: new Map(next.contents.drafts.map((draft) => [draft.id, draft.history.map(({ id }) => id)])),
                presets: new Set(next.contents.presets.filter(({ id }) => !next.presetDuplicates.includes(id)).map(({ id }) => id)),
            };
        });
    }

    function restore() {
        const checked = review;
        if (!checked || !hasPresetSpace) return;
        const contents: BackupContents = {
            drafts: checked.contents.drafts.filter(({ id }) => restoreChoices.drafts.has(id)).map((draft) => ({
                ...draft,
                history: draft.history.filter(({ id }) => restoreChoices.drafts.get(draft.id)?.includes(id)),
            })),
            presets: checked.contents.presets.filter(({ id }) => restoreChoices.presets.has(id)),
        };
        return run(async (signal) => {
            const result = await workspace.restoreWorkspaceBackup(contents);
            if (signal.aborted) return;
            message = `새 초안 ${result.drafts}개, 프리셋 ${result.presets}개를 추가했습니다.${result.duplicates ? ` 중복 ${result.duplicates}개를 건너뛰었습니다.` : ""}`;
            error = result.presetError;
            if (!result.presetError) {
                review = undefined;
                return;
            }
            // The draft transaction already committed before the preset write was attempted.
            const processed = new Set(contents.drafts.map(({ id }) => id));
            review = {
                ...checked,
                contents: {
                    ...checked.contents,
                    drafts: checked.contents.drafts.filter(({ id }) => !processed.has(id)),
                },
            };
            restoreChoices = { ...restoreChoices, drafts: new Map() };
        });
    }
</script>

{#snippet items(drafts: DraftChoice[], presets: PresetChoice[], choices: Choices, restoring: boolean)}
    <fieldset disabled={busy}>
        <legend>초안과 기록</legend>
        {#each drafts as draft (draft.id)}
            <div class="backup-draft">
                <label>
                    <input type="checkbox" checked={choices.drafts.has(draft.id)} onchange={(event) => selectDraft(choices, draft, event.currentTarget.checked, restoring)} />
                    <span>{draft.title}{draft.archived ? " · 보관됨" : ""}{draft.duplicate ? " · 같은 초안과 기록이 있음" : ""}</span>
                </label>
                {#if choices.drafts.has(draft.id)}
                    <div class="backup-history">
                        {#if draft.history}
                            {#each draft.history as row (row.id)}
                                <label>
                                    <input type="checkbox" checked={choices.drafts.get(draft.id)?.includes(row.id)} onchange={(event) => selectHistory(choices, draft.id, row.id, event.currentTarget.checked, restoring)} />
                                    <span>{row.name} · {workspace.presetDateLabel(row.updatedAt)}</span>
                                </label>
                            {:else}
                                <span class="ui-hint">저장된 기록이 없습니다.</span>
                            {/each}
                        {:else if !restoring}
                            <button type="button" class="ui-btn ui-btn--outline" disabled={histories.get(draft.id) === "loading"} onclick={() => loadHistory(draft.id)}>
                                {histories.get(draft.id) === "loading" ? "기록 읽는 중" : histories.get(draft.id) === "error" ? "기록 다시 읽기" : "기록 고르기"}
                            </button>
                        {/if}
                    </div>
                {/if}
            </div>
        {:else}
            <span class="ui-hint">선택할 초안이 없습니다.</span>
        {/each}
    </fieldset>
    <fieldset disabled={busy}>
        <legend>프리셋</legend>
        {#each presets as preset (preset.id)}
            <label>
                <input type="checkbox" disabled={restoring && preset.duplicate} checked={choices.presets.has(preset.id)} onchange={(event) => selectPreset(choices, preset.id, event.currentTarget.checked, restoring)} />
                <span>{preset.name}{preset.duplicate ? " · 같은 프리셋이 있음" : ""}</span>
            </label>
        {:else}
            <span class="ui-hint">선택할 프리셋이 없습니다.</span>
        {/each}
    </fieldset>
{/snippet}

<section class="ui-section backup" aria-label="작업 공간 백업">
    <span class="ui-section-title">작업 공간 백업</span>
    <div class="ui-inline-group">
        <button class="ui-btn ui-btn--outline" type="button" disabled={busy} aria-expanded={exporting} onclick={() => { exporting = !exporting; review = undefined; }}>
            백업 항목 선택
        </button>
        <button class="ui-btn ui-btn--outline" type="button" disabled={busy || workspace.editorMountState !== "ready"} onclick={() => input.click()}>
            복원 파일 열기
        </button>
        <input hidden bind:this={input} type="file" accept=".json,application/json" aria-label="작업 공간 백업 JSON 파일" onchange={chooseFile} />
    </div>
    {#if exporting && !review}
        <div class="backup-items" aria-label="백업할 항목" role="group">
            {@render items(exportItems, workspace.presets, exportChoices, false)}
        </div>
        <button class="ui-btn ui-btn--primary" type="button" disabled={busy || (!exportChoices.drafts.size && !exportChoices.presets.size)} onclick={download}>
            선택 항목 백업 파일 저장
        </button>
    {/if}
    {#if review}
        <div class="backup-items" aria-label="복원할 항목" role="group">
            <p class="ui-hint">선택한 초안을 새로 추가합니다. 보관됐던 글은 열 수 있는 초안으로 추가되고, 중복 항목은 건너뜁니다.</p>
            {@render items(importItems, importPresets, restoreChoices, true)}
            {#if importPresets.length}
                <p class="ui-hint" class:is-error={!hasPresetSpace}>
                    {review.presetCapacity === undefined ? "프리셋 저장소를 읽을 수 없습니다." : `프리셋을 ${review.presetCapacity}개 더 저장할 수 있습니다.`}
                </p>
            {/if}
        </div>
        <div class="ui-inline-group">
            <button class="ui-btn ui-btn--primary" type="button" disabled={busy || !hasPresetSpace || (!restoreChoices.drafts.size && !restoreChoices.presets.size)} onclick={restore}>선택 항목 복원</button>
            <button class="ui-btn ui-btn--outline" type="button" disabled={busy} onclick={() => review = undefined}>복원 취소</button>
        </div>
    {/if}
    {#if busy}<p class="ui-hint" role="status">백업 작업 중입니다.</p>{/if}
    {#if message}<p class="ui-hint" role="status">{message}</p>{/if}
    {#if error}<p class="ui-hint is-error" role="alert">{error}</p>{/if}
</section>

<style>
    .backup-items, fieldset, .backup-draft, .backup-history { display: grid; gap: 6px; min-width: 0; }
    fieldset { margin: 0; padding: 8px; border: 1px solid var(--line); border-radius: 8px; }
    legend { padding-inline: 4px; font-weight: 750; }
    label { display: flex; align-items: flex-start; gap: 6px; overflow-wrap: anywhere; }
    .backup-history { padding-inline-start: 20px; }
</style>
