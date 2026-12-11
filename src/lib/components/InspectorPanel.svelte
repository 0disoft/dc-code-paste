<script lang="ts">
    import { getContext } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import { isComposingKeyEvent } from "#lib/editor/keyboard-shortcuts.ts";
    import BlockActionsSection from "./BlockActionsSection.svelte";
    import SelectedBlockExport from "./SelectedBlockExport.svelte";
    import SummaryAppearanceSection from "./SummaryAppearanceSection.svelte";
    import CodeBlockSection from "./CodeBlockSection.svelte";
    import CalloutSection from "./CalloutSection.svelte";
    import InlineFormatSection from "./InlineFormatSection.svelte";
    import SelectionTextSection from "./SelectionTextSection.svelte";
    import ReadingIntentSection from "./ReadingIntentSection.svelte";
    import SentenceSourceSection from "./SentenceSourceSection.svelte";
    import SentenceRelationSection from "./SentenceRelationSection.svelte";
    import SentenceRelationsList from "./SentenceRelationsList.svelte";
    import type { RelationAnchor } from "#lib/editor/sentence-relations.ts";
    import DocumentSourcesSection from "./DocumentSourcesSection.svelte";
    import WritingDefaultsSection from "./WritingDefaultsSection.svelte";
    import ArticleSettingsSection from "./ArticleSettingsSection.svelte";
    import Megaphone from "@lucide/svelte/icons/megaphone";
    import Type from "@lucide/svelte/icons/type";
    import Check from "@lucide/svelte/icons/check";

    type Props = {
        open?: boolean;
        compact?: boolean;
        onBlockAction?: () => void;
        sourceRequest?: number;
        relationRequest?: number;
        reviewRequest?: number;
        onReadingNotes: () => void;
        onRelationNavigate: (anchor: RelationAnchor) => void;
        onRelationCompare: (id: string) => void;
        onSourceNavigate?: (href: string, from: number, to: number) => void;
    };

    let { open = true, compact = false, onBlockAction, sourceRequest = 0, relationRequest = 0, reviewRequest = 0, onReadingNotes, onSourceNavigate, onRelationNavigate, onRelationCompare }: Props = $props();

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);

    $effect(() => {
        if (workspace.isLinkPanelOpen || (workspace.activeToolPanel === "code" && workspace.selectedBlockInfo?.type === "codeBlock")) tab = "selection";
    });

    const tabs = [
        { id: "selection", label: "선택한 블록" },
        { id: "article", label: "전체 글" },
        { id: "review", label: "검토" },
    ] as const;
    type InspectorTab = typeof tabs[number]["id"];
    let tab = $state<InspectorTab>("selection");
    $effect(() => { if (sourceRequest + relationRequest + reviewRequest > 0) tab = "review"; });

    function tabKey(event: KeyboardEvent) {
        if (isComposingKeyEvent(event) || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const index = tabs.findIndex(({ id }) => id === tab);
        const step = event.key === "ArrowLeft" ? -1 : 1;
        const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + step + tabs.length) % tabs.length;
        tab = tabs[next]!.id;
        document.getElementById(`${tab}-tab`)?.focus({ preventScroll: true });
    }

    const descriptions: Record<string, string> = {
        summaryBox: "핵심 내용을 요약해 강조하는 블록입니다.",
        paragraph: "본문 문단입니다. 글자 서식과 블록 도구를 쓸 수 있습니다.",
        heading: "제목 블록입니다.",
        bulletList: "글머리 목록입니다. 항목을 추가하거나 번호 목록으로 바꿀 수 있습니다.",
        orderedList: "번호 목록입니다. 항목을 추가하거나 글머리 목록으로 바꿀 수 있습니다.",
        sectionHeading: "섹션 제목 블록입니다.",
        blockquote: "인용문 블록입니다. 인용 스타일을 고를 수 있습니다.",
        codeBlock: "코드블록입니다. 언어, 파일명, 줄 강조와 테마를 정합니다.",
        linkBox: "링크박스 블록입니다. 주소와 라벨을 바꿀 수 있습니다.",
        heroBlock: "글 머리 블록입니다. 라벨과 제목을 바꿀 수 있습니다.",
        tutorialBlock: "단계별 안내 블록입니다.",
        comparisonBlock: "좌우 비교 블록입니다.",
        referenceList: "참고 자료 목록 블록입니다.",
        ctaButton: "버튼 블록입니다. 링크 주소와 라벨을 바꿀 수 있습니다.",
        ctaGroup: "버튼을 묶은 블록입니다. 정렬 방식을 고를 수 있습니다.",
    };

    const blockInfo = $derived(workspace.selectedBlockInfo);
    const blockType = $derived(blockInfo?.type ?? "");
    const blockDescription = $derived(
        descriptions[blockType] ?? "이 블록에서 바꿀 수 있는 설정을 모았습니다.",
    );
    const calloutSelected = $derived(
        workspace.isCalloutActive(),
    );
    const labelTarget = $derived(workspace.blockLabelTarget);
    const ctaGroupSelected = $derived(workspace.isActive("ctaGroup"));

    function handleLabelKeydown(event: KeyboardEvent) {
        if (isComposingKeyEvent(event)) return;
        workspace.applyBlockLabelOnEnter(event);
    }
</script>

<aside id="inspector-rail" class="rail rail-right" data-open={open} data-drawer={compact} inert={compact && !open} aria-label="블록 설정">
    <div class="rail-head">
        <div class="ui-segmented ui-segmented--fill" role="tablist" aria-label="설정 범위">
            {#each tabs as item (item.id)}
                <button id={`${item.id}-tab`} class:is-active={tab === item.id} type="button" role="tab"
                    aria-selected={tab === item.id} aria-controls={`${item.id}-tabpanel`}
                    tabindex={tab === item.id ? 0 : -1} onclick={() => (tab = item.id)} onkeydown={tabKey}>{item.label}</button>
            {/each}
        </div>
    </div>

    {#if tab === "selection"}
        <div
            id="selection-tabpanel"
            class="rail-scroll"
            role="tabpanel"
            aria-labelledby="selection-tab"
        >
            <SelectedBlockExport />
            {#if blockInfo === null}
                <div class="ui-card">
                    <strong>선택한 블록 없음</strong>
                    <span>
                        글에서 블록을 누르면 그 블록의 설정이 여기에 나타납니다. 요약 블록은 테마,
                        정렬, 내부 여백을 바로 바꿀 수 있습니다.
                    </span>
                </div>
            {:else}
                <div class="inspector-head">
                    <h2 class="inspector-title">{blockInfo.label}</h2>
                    <p class="ui-section-note">{blockDescription}</p>
                </div>

                <BlockActionsSection onAction={onBlockAction} />

                {#if blockInfo.type === "summaryBox"}
                    <SummaryAppearanceSection />
                {/if}

                {#if blockInfo.type === "codeBlock"}
                    <CodeBlockSection />
                {/if}

                {#if calloutSelected}
                    <CalloutSection />
                {/if}

                {#if ctaGroupSelected}
                    <section class="ui-section" aria-label="버튼묶음">
                        <span class="ui-section-title">
                            <Megaphone size={15} aria-hidden="true" /> 버튼묶음
                        </span>
                        <label class="ui-field">
                            <span class="ui-label">정렬</span>
                            <select
                                class="ui-select"
                                bind:value={workspace.ctaGroupLayout}
                                aria-label="버튼묶음 정렬"
                                onchange={workspace.updateActiveCtaGroupLayout}
                            >
                                {#each workspace.ctaGroupLayoutOptions as item (item.value)}
                                    <option value={item.value}>{item.label}</option>
                                {/each}
                            </select>
                        </label>
                    </section>
                {/if}

                {#if labelTarget && blockInfo.type !== "summaryBox"}
                    <section class="ui-section" aria-label="블록 라벨">
                        <span class="ui-section-title">
                            <Type size={15} aria-hidden="true" /> 블록 라벨
                        </span>
                        <label class="ui-field">
                            <span class="ui-label">라벨</span>
                            <input
                                class="ui-input"
                                type="text"
                                bind:this={workspace.blockLabelInput}
                                bind:value={workspace.blockLabelDraft}
                                aria-label="블록 라벨"
                                placeholder={workspace.blockLabelPlaceholder()}
                                onkeydown={handleLabelKeydown}
                            />
                        </label>
                        <button
                            class="ui-btn ui-btn--outline"
                            type="button"
                            aria-label="라벨 적용"
                            onclick={workspace.applyBlockLabel}
                        >
                            <Check size={16} aria-hidden="true" />
                            <span>라벨 적용</span>
                        </button>
                    </section>
                {/if}

            {/if}

            <ReadingIntentSection />
            <SelectionTextSection />

            {#if blockInfo && !["paragraph", "heading", "bulletList", "orderedList"].includes(blockInfo.type) && !workspace.isLinkPanelOpen}
                <details class="ui-disclosure">
                    <summary>글자 서식</summary>
                    <InlineFormatSection />
                </details>
            {:else}
                <InlineFormatSection />
            {/if}
        </div>
    {:else if tab === "article"}
        <div
            id="article-tabpanel"
            class="rail-scroll"
            role="tabpanel"
            aria-labelledby="article-tab"
        >
            <ArticleSettingsSection />
            <WritingDefaultsSection />
        </div>
    {:else}
        <div id="review-tabpanel" class="rail-scroll" role="tabpanel" aria-labelledby="review-tab">
            <section class="ui-section" aria-label="읽기 메모 검토">
                <button type="button" class="ui-btn ui-btn--outline" disabled={workspace.editorMountState !== "ready"} onclick={onReadingNotes}>읽기 메모 보기</button>
            </section>
            <SentenceSourceSection onApplied={onBlockAction} />
            <DocumentSourcesSection onNavigate={onSourceNavigate} />
            <SentenceRelationSection request={relationRequest} onApplied={onBlockAction} onNavigate={onRelationNavigate} onCompare={onRelationCompare} />
            <details class="ui-disclosure">
                <summary>이 글의 문장 관계</summary>
                <SentenceRelationsList entries={workspace.sentenceRelations} onNavigate={onRelationNavigate} onCompare={onRelationCompare} onRemoved={onBlockAction} label="이 글의 문장 관계 목록" />
            </details>
        </div>
    {/if}
</aside>

<style>
    .inspector-head {
        display: grid;
        gap: 4px;
    }

    .inspector-title {
        margin: 0;
        color: var(--text);
        font-size: 1.25rem;
        font-weight: 700;
    }
</style>
