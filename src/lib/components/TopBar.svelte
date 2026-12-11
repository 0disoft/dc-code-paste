<script lang="ts">
    import { getContext } from "svelte";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import type { WorkspaceState } from "#lib/state/workspace.svelte.ts";
    import Undo2 from "@lucide/svelte/icons/undo-2";
    import Redo2 from "@lucide/svelte/icons/redo-2";
    import RotateCcw from "@lucide/svelte/icons/rotate-ccw";
    import LayoutTemplate from "@lucide/svelte/icons/layout-template";
    import Check from "@lucide/svelte/icons/check";
    import Loader2 from "@lucide/svelte/icons/loader-circle";
    import Clipboard from "@lucide/svelte/icons/clipboard";
    import FileText from "@lucide/svelte/icons/file-text";
    import FilePlus from "@lucide/svelte/icons/file-plus";
    import Sparkles from "@lucide/svelte/icons/sparkles";
    import Save from "@lucide/svelte/icons/save";
    import Code2 from "@lucide/svelte/icons/code-xml";
    import WandSparkles from "@lucide/svelte/icons/wand-sparkles";
    import Eye from "@lucide/svelte/icons/eye";
    import Type from "@lucide/svelte/icons/type";
    import Focus from "@lucide/svelte/icons/focus";
    import PanelLeft from "@lucide/svelte/icons/panel-left";
    import PanelRight from "@lucide/svelte/icons/panel-right";
    import SquareArrowOutUpRight from "@lucide/svelte/icons/square-arrow-out-up-right";
    import MobileEditingBar from "./MobileEditingBar.svelte";
    import OverflowMenu from "./OverflowMenu.svelte";
    import type { WorkspaceView } from "#lib/state/workspace-view.svelte.ts";

    type Props = {
        view: WorkspaceView;
        onSelectView: (view: WorkspaceView) => void;
        onShowHtmlSource: () => void;
        onExportMarkdown: () => void;
        onNewArticle: () => void;
        onToggleMarkdown: (trigger: HTMLButtonElement) => void;
        leftRailOpen: boolean;
        rightRailOpen: boolean;
        onToggleLeftRail: () => void;
        onToggleRightRail: () => void;
        focusMode: boolean;
        onToggleFocusMode: () => void;
        readingMode?: boolean;
        onStartReading: () => void;
        onEndReading: () => void;
        onEditPurpose: () => void;
        onOpenThoughtFragments: () => void;
        onOpenReview: () => void;
    };

    let {
        view,
        onSelectView,
        onShowHtmlSource,
        onExportMarkdown,
        onNewArticle,
        onToggleMarkdown,
        leftRailOpen,
        rightRailOpen,
        onToggleLeftRail,
        onToggleRightRail,
        focusMode,
        onToggleFocusMode,
        readingMode = false,
        onStartReading,
        onEndReading,
        onEditPurpose,
        onOpenThoughtFragments,
        onOpenReview,
    }: Props = $props();

    const workspace = getContext<WorkspaceState>(WORKSPACE_CONTEXT_KEY);

    const savedAtLabel = $derived(
        workspace.draftLastSavedAt && !Number.isNaN(Date.parse(workspace.draftLastSavedAt))
            ? new Date(workspace.draftLastSavedAt).toLocaleTimeString("ko-KR", {
                  hour: "2-digit",
                  minute: "2-digit",
              })
            : "",
    );

    const draftStatusLabel = $derived(
        workspace.draftSaveState === "dirty"
            ? "저장 대기 중"
            : workspace.draftSaveState === "saving"
              ? "저장 중"
              : workspace.draftSaveState === "saved"
                ? `이 브라우저에 저장됨${savedAtLabel ? ` · ${savedAtLabel}` : ""}`
                : workspace.draftSaveState === "error"
                  ? "저장 실패 · 이 탭의 내용을 복사해 보관하세요"
                  : workspace.draftSaveState === "conflict"
                    ? "다른 탭에서 초안이 변경됐습니다 · 자동 저장 중지"
                    : "저장 준비 중",
    );

    const draftStatusTone = $derived(
        workspace.draftSaveState === "saved"
            ? "is-saved"
            : workspace.draftSaveState === "error" || workspace.draftSaveState === "conflict"
              ? "is-error"
              : workspace.draftSaveState === "dirty" || workspace.draftSaveState === "saving"
                ? "is-warning"
                : "",
    );

    const showSavedCheck = $derived(
        workspace.draftSaveState === "saved" || workspace.draftSaveState === "saving",
    );

    const characterCount = $derived(workspace.documentSummary.characters.toLocaleString());

    const documentTitle = $derived.by(() => {
        const { heading, paragraph } = workspace.documentSummary;
        const text = heading || paragraph;
        if (!text) return "제목 없는 글";
        return text.length > 64 ? `${text.slice(0, 64)}…` : text;
    });

</script>

{#snippet writingActions(desktop: boolean)}
    <div class="writing-actions" class:desktop role="group" aria-label="글 시작">
        <button class="ui-btn" class:ui-btn--chrome={desktop} type="button"
            disabled={workspace.editorMountState !== "ready" || !workspace.activeDraftId || workspace.draftSwitching}
            onclick={onNewArticle}>
            <FilePlus size={16} aria-hidden="true" /> 새 글
        </button>
        <button class="ui-btn" class:ui-btn--chrome={desktop} class:is-active={workspace.isMarkdownPanelOpen}
            type="button" aria-label="Markdown 가져오기" aria-controls="markdown-panel"
            aria-expanded={workspace.isMarkdownPanelOpen} data-markdown-trigger
            disabled={workspace.editorMountState !== "ready"}
            onclick={(event) => onToggleMarkdown(event.currentTarget)}>
            <FileText size={16} aria-hidden="true" /> Markdown
        </button>
    </div>
{/snippet}

<header class="topbar" aria-label="글 편집 도구">
    <span class="topbar-brand">
        <Clipboard size={16} aria-hidden="true" />
        <span class="brand-full">dc-code-paste</span>
        <span class="brand-short">dc-paste</span>
    </span>
    <span class="topbar-divider" aria-hidden="true"></span>
    <p class="topbar-title" title={documentTitle}>
        <span class="topbar-title-text">{documentTitle}</span>
        <span class="topbar-title-meta">{characterCount}자</span>
        {#if readingMode}<span class="focus-mode-label" role="status">읽는 중</span>{:else if focusMode}<span class="focus-mode-label" role="status">집중 중</span>{/if}
    </p>

    {#if !readingMode}<button
        class="ui-btn ui-btn--chrome ui-btn--icon rail-toggle"
        type="button"
        aria-label="블록 삽입 패널"
        aria-pressed={leftRailOpen}
        onclick={onToggleLeftRail}
    >
        <PanelLeft size={18} />
    </button>
    <button
        class="ui-btn ui-btn--chrome ui-btn--icon rail-toggle"
        type="button"
        aria-label="블록 설정 패널"
        aria-pressed={rightRailOpen}
        onclick={onToggleRightRail}
    >
        <PanelRight size={18} />
    </button>
    {/if}

    <div class="topbar-actions">
        <button
            class="ui-btn ui-btn--chrome ui-btn--icon is-quiet topbar-undo"
            type="button"
            title="실행 취소"
            aria-label="실행 취소"
            disabled={!workspace.canUndo()}
            onclick={() => workspace.runHistoryCommand("undo", !readingMode)}
        >
            <Undo2 size={17} />
        </button>
        <button
            class="ui-btn ui-btn--chrome ui-btn--icon is-quiet topbar-undo"
            type="button"
            title="다시 실행"
            aria-label="다시 실행"
            disabled={!workspace.canRedo()}
            onclick={() => workspace.runHistoryCommand("redo", !readingMode)}
        >
            <Redo2 size={17} />
        </button>

        <span class="topbar-status {draftStatusTone}" role="status" title={draftStatusLabel}>
            {#if showSavedCheck}
                {#if workspace.draftSaveState === "saving"}
                    <span class="spin-icon"><Loader2 size={14} /></span>
                {:else}
                    <Check size={14} aria-hidden="true" />
                {/if}
            {/if}
            <span>{workspace.draftSaveState === "error" ? "저장 실패" : workspace.draftSaveState === "conflict" ? "저장 충돌" : draftStatusLabel}</span>
        </span>

        <button
            class="ui-btn ui-btn--chrome topbar-preview"
            class:is-active={readingMode || view === "preview"}
            type="button"
            aria-label={readingMode ? "글쓰기" : view === "editor" ? "미리보기" : "글쓰기"}
            aria-pressed={readingMode || view === "preview"}
            onclick={() => readingMode ? onEndReading() : onSelectView(view === "editor" ? "preview" : "editor")}
        >
            {#if !readingMode && view === "editor"}<Eye size={17} aria-hidden="true" />{:else}<Type size={17} aria-hidden="true" />{/if}
            <span>{readingMode ? "글쓰기" : view === "editor" ? "미리보기" : "글쓰기"}</span>
        </button>

        {@render writingActions(true)}
        <OverflowMenu label="더보기 메뉴" menuLabel="도구 메뉴">
            <button class="ui-menu-item" type="button" role="menuitem" aria-label="생각 조각" disabled={workspace.editorMountState !== "ready"} onclick={onOpenThoughtFragments}><FileText size={16} aria-hidden="true" /><span>생각 조각</span></button>
            <button class="ui-menu-item" type="button" role="menuitem" aria-label="이 글의 목적" disabled={workspace.editorMountState !== "ready"} onclick={onEditPurpose}><FileText size={16} aria-hidden="true" /><span>이 글의 목적</span></button>
            <button
                class="ui-menu-item"
                class:is-active={workspace.isMarkdownPanelOpen}
                type="button"
                role="menuitem"
                aria-label="Markdown"
                aria-expanded={workspace.isMarkdownPanelOpen}
                aria-controls="markdown-panel"
                data-markdown-trigger
                onclick={(event) => onToggleMarkdown(event.currentTarget)}
            >
                <FileText size={16} aria-hidden="true" />
                <span>마크다운 불러오기</span>
            </button>
            <button
                class="ui-menu-item"
                class:is-active={workspace.isLlmPanelOpen ||
                    workspace.llmGenerationState === "loading"}
                type="button"
                role="menuitem"
                aria-label="AI 작성"
                aria-expanded={workspace.isLlmPanelOpen}
                aria-controls="llm-panel"
                onclick={workspace.toggleLlmPanel}
            >
                {#if workspace.llmGenerationState === "loading"}
                    <span class="spin-icon"><Loader2 size={16} /></span>
                {:else}
                    <Sparkles size={16} aria-hidden="true" />
                {/if}
                <span>AI로 초안 만들기</span>
            </button>
            <button
                class="ui-menu-item"
                class:is-active={workspace.isStoragePanelOpen}
                type="button"
                role="menuitem"
                aria-label="저장함"
                aria-expanded={workspace.isStoragePanelOpen}
                aria-controls="storage-panel"
                onclick={workspace.toggleStoragePanel}
            >
                <Save size={16} aria-hidden="true" />
                <span>저장함</span>
                <small>{workspace.presets.length}개</small>
            </button>

            <span class="ui-menu-sep" aria-hidden="true"></span>

            <button class="ui-menu-item" type="button" role="menuitem" disabled={workspace.editorMountState !== "ready"} onclick={onOpenReview}><Check size={16} aria-hidden="true" /><span>글 검토</span></button>

            <button class="ui-menu-item" type="button" role="menuitem" aria-label={readingMode ? "읽어보기 끝내기" : "처음부터 읽어보기"} disabled={workspace.editorMountState !== "ready"} onclick={() => readingMode ? onEndReading() : onStartReading()}><Eye size={16} aria-hidden="true" /><span>{readingMode ? "읽어보기 끝내기" : "처음부터 읽어보기"}</span></button>

            <button class="ui-menu-item" class:is-active={focusMode} type="button" role="menuitemcheckbox" aria-label={focusMode ? "집중 모드 끝내기" : "집중해서 쓰기"} aria-checked={focusMode} onclick={onToggleFocusMode}>
                <Focus size={16} aria-hidden="true" /><span>{focusMode ? "집중 모드 끝내기" : "집중해서 쓰기"}</span>
            </button>

            <button class="ui-menu-item" type="button" role="menuitem" aria-label="마지막 복사 결과" disabled={!workspace.lastCopiedOutput} onclick={() => workspace.openCopiedOutput()}>
                <Clipboard size={16} aria-hidden="true" />
                <span>마지막 복사 결과</span>
            </button>

            <button
                class="ui-menu-item"
                type="button"
                role="menuitem"
                aria-label="HTML 원문 보기"
                onclick={onShowHtmlSource}
            >
                <Code2 size={16} aria-hidden="true" />
                <span>HTML 원문 보기</span>
            </button>
            <button
                class="ui-menu-item"
                type="button"
                role="menuitem"
                disabled={workspace.editorMountState !== "ready"}
                onclick={onExportMarkdown}
            >
                <FileText size={16} aria-hidden="true" />
                <span>Markdown 내보내기</span>
            </button>
            <button
                class="ui-menu-item"
                type="button"
                role="menuitem"
                aria-label="LLM 가이드 복사"
                disabled={workspace.isCopying}
                onclick={workspace.copyLlmAuthoringGuide}
            >
                {#if workspace.llmPromptCopyState === "copied"}
                    <Check size={16} aria-hidden="true" />
                {:else}
                    <WandSparkles size={16} aria-hidden="true" />
                {/if}
                <span>{workspace.llmPromptCopyLabel}</span>
            </button>

            <span class="ui-menu-sep" aria-hidden="true"></span>

            <button
                class="ui-menu-item"
                type="button"
                role="menuitem"
                aria-label="예시 템플릿"
                onclick={workspace.applyExampleTemplate}
            >
                <LayoutTemplate size={16} aria-hidden="true" />
                <span>예시 템플릿</span>
            </button>
            <button
                class="ui-menu-item"
                type="button"
                role="menuitem"
                aria-label="초기화"
                onclick={workspace.resetDraft}
            >
                <RotateCcw size={16} aria-hidden="true" />
                <span>초기화</span>
            </button>

            <span class="ui-menu-sep" aria-hidden="true"></span>

            <a
                class="ui-menu-item"
                role="menuitem"
                href="https://github.com/0disoft/dc-code-paste"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub 저장소 새 탭으로 열기"
            >
                <SquareArrowOutUpRight size={16} aria-hidden="true" />
                <span>GitHub 저장소</span>
            </a>
        </OverflowMenu>

        <button
            class="ui-btn ui-btn--primary"
            type="button"
            title={workspace.copyLabel}
            aria-label={workspace.copyLabel}
            onclick={workspace.copyPreview}
            data-copy-trigger="preview"
            disabled={workspace.isCopyDisabled}
        >
            {#if workspace.copyState === "copied"}
                <Check size={17} aria-hidden="true" />
            {:else if workspace.isCopying || workspace.isRendering}
                <span class="spin-icon"><Loader2 size={17} /></span>
            {:else}
                <Clipboard size={17} aria-hidden="true" />
            {/if}
            <span>{workspace.copyLabel}</span>
        </button>
    </div>
</header>

<MobileEditingBar status={draftStatusLabel}>
    {@render writingActions(false)}
</MobileEditingBar>

{#if workspace.draftSaveState === "error" || workspace.draftSaveState === "conflict"}
    <div class="save-warning" role="alert">
        <span>{draftStatusLabel}</span>
        {#if workspace.draftSaveState === "error"}
            <button class="ui-btn ui-btn--outline" type="button" onclick={workspace.retryDraftSave}>다시 저장</button>
        {:else}
            <button class="ui-btn ui-btn--outline" type="button" onclick={workspace.loadOtherTabDraft}>다른 탭 초안 불러오기</button>
            <button class="ui-btn ui-btn--outline" type="button" onclick={workspace.overwriteOtherTabDraft}>이 탭 내용으로 저장</button>
            <button class="ui-btn ui-btn--outline" type="button" disabled={workspace.draftSwitching} onclick={workspace.saveConflictAsDraft}>내 글을 새 초안으로 저장</button>
        {/if}
    </div>
{/if}

<style>
    .writing-actions { display: flex; align-items: center; gap: 4px; }
    .writing-actions button { white-space: nowrap; }

    @media (max-width: 1100px) {
        .writing-actions.desktop { display: none; }
        .writing-actions button { padding-inline: 5px; font-size: 12px; }
    }
</style>
