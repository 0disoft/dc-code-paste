<script lang="ts">
    import { onMount, setContext, tick, untrack } from "svelte";
    import { dev } from "$app/env";
    import { resolve } from "$app/paths";
    import type { PaletteBlockKind } from "#lib/editor/block-inspector.ts";
    import type { ReadingPassage } from "#lib/editor/reading-path.ts";
    import type { EmphasisPassage } from "#lib/editor/emphasis-review.ts";
    import type { RelationAnchor } from "#lib/editor/sentence-relations.ts";
    import { createWorkspaceState } from "#lib/state/workspace.svelte.ts";
    import { createWorkspaceView } from "#lib/state/workspace-view.svelte.ts";
    import { WORKSPACE_CONTEXT_KEY } from "#lib/state/workspace-context.ts";
    import StoragePanel from "#lib/components/StoragePanel.svelte";
    import MarkdownPanel from "#lib/components/MarkdownPanel.svelte";
    import LLMPanel from "#lib/components/LLMPanel.svelte";
    import AiCandidateReview from "#lib/components/AiCandidateReview.svelte";
    import TopBar from "#lib/components/TopBar.svelte";
    import BlockSidebar from "#lib/components/BlockSidebar.svelte";
    import InspectorPanel from "#lib/components/InspectorPanel.svelte";
    import EditorCanvas from "#lib/components/EditorCanvas.svelte";
    import PreviewCanvas from "#lib/components/PreviewCanvas.svelte";
    import CopyRecovery from "#lib/components/CopyRecovery.svelte";
    import MarkdownExportDialog from "#lib/components/MarkdownExportDialog.svelte";
    import WritingPurposeDialog from "#lib/components/WritingPurposeDialog.svelte";
    import ThoughtFragmentsDialog from "#lib/components/ThoughtFragmentsDialog.svelte";
    import { relationFreeDocument } from "#lib/editor/relation-free-document.ts";
    import type { MarkdownApplyMode } from "#lib/editor/markdown-import-validation.ts";
    import { isComposingKeyEvent } from "#lib/editor/keyboard-shortcuts.ts";
    import { activateOfflineUpdate, observeOfflineApp } from "#lib/state/offline-app.ts";

    const workspace = createWorkspaceState();
    let offlineReady = $state(false);
    let offline = $state(false);
    let waitingUpdate = $state<ServiceWorker | null>(null);
    let applyingUpdate = $state(false);
    let updateError = $state("");

    onMount(() => {
        if (dev) return;
        const events = new AbortController();
        const updateConnection = () => { offline = !navigator.onLine; };
        updateConnection();
        for (const type of ["online", "offline"]) {
            window.addEventListener(type, updateConnection, { signal: events.signal });
        }
        const root = new URL(resolve("/"), location.href);
        const stop = observeOfflineApp(new URL("service-worker.js", root), (ready, worker) => {
            offlineReady = ready;
            waitingUpdate = worker;
        });
        return () => { stop(); events.abort(); };
    });

    async function applyAppUpdate() {
        const worker = waitingUpdate;
        if (!worker || applyingUpdate) return;
        applyingUpdate = true;
        updateError = "";
        try {
            await tick();
            if (!(await workspace.saveBeforeAppUpdate())) {
                updateError = "초안을 저장한 뒤 다시 시도해 주세요.";
            } else {
                await activateOfflineUpdate(worker);
                if (await workspace.saveBeforeAppUpdate()) {
                    location.reload();
                    return;
                }
                updateError = "초안이 바뀌었습니다. 저장한 뒤 페이지를 다시 열어 주세요.";
            }
        } catch {
            updateError = "업데이트를 적용하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
        }
        applyingUpdate = false;
    }

    let leftRailOpen = $state(false);
    let rightRailOpen = $state(false);
    let compact = $state(false);
    let writingPurposeOpen = $state(false);
    let writingPurposeReturnFocus: HTMLElement | undefined;
    let thoughtFragmentsOpen = $state(false);
    let thoughtSelectionStored = $state(0);
    let thoughtFragmentsDockPreference = $state(false);
    const fragmentsDocked = $derived(thoughtFragmentsOpen && thoughtFragmentsDockPreference && !compact);
    let thoughtFragmentsReturnFocus: HTMLElement | undefined;
    let railReturn: (() => void) | undefined;
    let markdownReturnFocus: HTMLButtonElement | undefined;
    let newArticleError = $state("");
    let copiedOutputRequested = $state(false);
    $effect(() => {
        if (workspace.isCopiedOutputOpen) copiedOutputRequested = true;
    });
    const presentation = createWorkspaceView({
        setPreviewVisible: workspace.setPreviewVisible,
        captureCanvasPosition,
        restoreCanvas,
        closeRails,
        closePanels() {
            workspace.isStoragePanelOpen = false;
            workspace.isMarkdownPanelOpen = false;
            workspace.isLlmPanelOpen = false;
        },
        focusReading,
    });
    const selectWorkspaceView = presentation.select;
    const drawerMode = $derived(compact || presentation.focused || presentation.reading);
    let sourceRequest = $state(0);
    let relationRequest = $state(0);
    let reviewRequest = $state(0);
    let relationReviewId = $state<string>();
    const relationReview = $derived(workspace.sentenceRelations.find((entry) => entry.relation.id === relationReviewId));
    let readingNoteReviewId = $state<string>();
    const readingNoteReview = $derived(workspace.readingExperiment.notes.find((entry) => entry.note.id === readingNoteReviewId));

    function focusReading() {
        if (presentation.reading) document.getElementById("reading-experiment-view")?.focus({ preventScroll: true });
    }

    function openWritingPurpose() {
        if (workspace.editorMountState !== "ready") return;
        writingPurposeReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        closeRails();
        workspace.isStoragePanelOpen = false;
        workspace.isMarkdownPanelOpen = false;
        workspace.isLlmPanelOpen = false;
        writingPurposeOpen = true;
    }

    async function closeWritingPurpose() {
        if (!writingPurposeOpen) return;
        writingPurposeOpen = false;
        const target = writingPurposeReturnFocus;
        writingPurposeReturnFocus = undefined;
        await tick();
        focusWithoutScroll(target, '[aria-label="더보기 메뉴"]');
    }

    function openThoughtFragments() {
        if (workspace.editorMountState !== "ready") return;
        thoughtSelectionStored = 0;
        workspace.thoughtFragments.clearError();
        thoughtFragmentsReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
        closeRails();
        workspace.isStoragePanelOpen = false;
        workspace.isMarkdownPanelOpen = false;
        workspace.isLlmPanelOpen = false;
        thoughtFragmentsOpen = true;
    }

    function storeSelectedThoughtFragment() {
        if (workspace.editorMountState !== "ready") return;
        if (!thoughtFragmentsOpen) openThoughtFragments();
        else workspace.thoughtFragments.clearError();
        thoughtFragmentsReturnFocus = workspace.editor?.view.dom;
        thoughtSelectionStored = workspace.thoughtFragments.captureSelection() ? thoughtSelectionStored + 1 : 0;
    }

    async function toggleThoughtFragmentsDock() {
        if (compact || !thoughtFragmentsOpen) return;
        const restore = captureCanvasPosition();
        thoughtFragmentsDockPreference = !thoughtFragmentsDockPreference;
        closeRails();
        await tick();
        restore();
    }

    function dismissFragmentsForSettings() {
        if (!fragmentsDocked) return;
        thoughtFragmentsOpen = false;
        thoughtFragmentsReturnFocus = undefined;
    }

    async function closeThoughtFragments() {
        if (!thoughtFragmentsOpen) return;
        thoughtFragmentsOpen = false;
        const target = thoughtFragmentsReturnFocus;
        thoughtFragmentsReturnFocus = undefined;
        await tick();
        const editor = workspace.editor;
        if (editor && target === editor.view.dom) editor.view.focus();
        else focusWithoutScroll(target, '[aria-label="더보기 메뉴"]');
    }

    async function afterThoughtFragmentInserted() {
        if (!fragmentsDocked) { thoughtFragmentsOpen = false; thoughtFragmentsReturnFocus = undefined; }
        selectWorkspaceView("editor");
        await tick();
        const editor = workspace.editor;
        if (editor) { editor.view.focus(); editor.view.dispatch(editor.state.tr.scrollIntoView()); }
    }

    async function onThoughtFragmentNavigate(id: string) {
        if (!fragmentsDocked) { thoughtFragmentsOpen = false; thoughtFragmentsReturnFocus = undefined; }
        selectWorkspaceView("editor");
        await tick();
        workspace.thoughtFragments.navigate(id);
    }

    function startReading(showNotes = false) {
        if (workspace.editorMountState !== "ready") return;
        workspace.readingExperiment.clearError();
        return presentation.startReading(showNotes);
    }

    async function onReadingNoteNavigate(anchor: RelationAnchor, noteId: string) {
        if (!workspace.readingExperiment.notes.some((entry) => entry.note.id === noteId)) return;
        presentation.leaveReading();
        relationReviewId = undefined;
        readingNoteReviewId = noteId;
        await onRelationNavigate(anchor);
    }

    async function closeReadingNoteReview() {
        const restorePosition = captureCanvasPosition();
        readingNoteReviewId = undefined;
        await tick();
        restoreCanvas(restorePosition);
    }

    $effect(() => {
        if (readingNoteReviewId && !readingNoteReview) readingNoteReviewId = undefined;
    });

    $effect(() => {
        if (presentation.reading && (workspace.isStoragePanelOpen || workspace.isMarkdownPanelOpen || workspace.isLlmPanelOpen)) {
            presentation.leaveReading();
        }
    });

    $effect(() => {
        if (relationReviewId && !relationReview) relationReviewId = undefined;
    });

    async function onRelationCompare(id: string) {
        if (!workspace.sentenceRelations.some((entry) => entry.relation.id === id)) return;
        const restorePosition = captureCanvasPosition();
        selectWorkspaceView("editor");
        closeRails();
        relationReviewId = id;
        readingNoteReviewId = undefined;
        await tick();
        if (relationReviewId !== id) return;
        restoreCanvas(restorePosition, document.getElementById("sentence-relation-review"));
    }

    async function closeRelationReview() {
        const restorePosition = captureCanvasPosition();
        relationReviewId = undefined;
        await tick();
        restoreCanvas(restorePosition);
    }

    function onSourceRequest() {
        return openReview("source");
    }

    function onRelationRequest() {
        return openReview("relation");
    }

    async function openReview(section: "overview" | "source" | "relation") {
        const restore = captureCanvasPosition();
        const returnTarget = section === "overview" ? '[aria-label="더보기 메뉴"]' : undefined;
        railReturn = () => restoreCanvas(restore, returnTarget ? document.querySelector(returnTarget) : undefined);
        dismissFragmentsForSettings();
        selectWorkspaceView("editor");
        workspace.closeTransientPanels();
        leftRailOpen = false;
        rightRailOpen = true;
        const target = section === "source" ? "sentence-source-href" : section === "relation" ? "sentence-relation-kind" : "review-tab";
        if (section === "source") sourceRequest += 1;
        else if (section === "relation") relationRequest += 1;
        else reviewRequest += 1;
        await tick();
        if (!rightRailOpen) return;
        const control = document.getElementById(target);
        // The opened rail can scroll to a form while the article keeps its position.
        (control ?? document.getElementById("review-tab"))?.focus();
        restore();
    }

    async function onRelationNavigate(anchor: RelationAnchor) {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.navigateRelationAnchor(anchor);
    }

    async function onSourceNavigate(href: string, from: number, to: number) {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.navigateSentenceSource(href, from, to);
    }

    async function onPassageNavigate(passage: ReadingPassage) {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.navigateReadingPassage(passage);
    }

    async function onEmphasisNavigate(passage: EmphasisPassage) {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.navigateEmphasisPassage(passage);
    }

    $effect(() => {
        const version = workspace.documentReplacementVersion;
        if (!version) return;
        untrack(() => {
            presentation.resetForDraft();
            closeRails();
            workspace.isStoragePanelOpen = false;
            newArticleError = "";
            markdownReturnFocus = undefined;
            relationReviewId = undefined;
            readingNoteReviewId = undefined;
            writingPurposeOpen = false;
            writingPurposeReturnFocus = undefined;
            thoughtFragmentsOpen = false;
            thoughtFragmentsReturnFocus = undefined;
            void tick().then(() => {
                if (workspace.documentReplacementVersion === version) workspace.editor?.commands.focus("start");
            });
        });
    });

    onMount(() => {
        const query = window.matchMedia("(max-width: 1100px)");
        function updateMode() {
            const activeRail = document.activeElement?.closest(".rail");
            compact = query.matches;
            closeRails();
            if (activeRail && (compact || presentation.focused)) {
                const label = activeRail.id === "block-rail" ? "블록 삽입 패널" : "블록 설정 패널";
                void tick().then(() => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus({ preventScroll: true }));
            }
        }
        updateMode();
        query.addEventListener("change", updateMode);
        return () => query.removeEventListener("change", updateMode);
    });

    async function toggleRail(side: "left" | "right") {
        if (side === "right") dismissFragmentsForSettings();
        const opening = side === "left" ? !leftRailOpen : !rightRailOpen;
        if (!opening && drawerMode) return dismissRail();
        const restore = drawerMode && opening ? captureCanvasPosition() : undefined;
        if (restore) {
            const label = side === "left" ? "블록 삽입 패널" : "블록 설정 패널";
            railReturn = () => restoreCanvas(restore, document.querySelector(`button[aria-label="${label}"]`));
        }
        leftRailOpen = side === "left" && opening;
        rightRailOpen = side === "right" && opening;
        if (opening && drawerMode) {
            await tick();
            if (side === "left" ? !leftRailOpen : !rightRailOpen) return;
            const id = side === "left" ? "block-rail" : "inspector-rail";
            focusWithoutScroll(document.querySelector(`#${id} [role="tab"][aria-selected="true"]`) ?? document.querySelector(`#${id} button`));
            restore?.();
        }
    }

    async function onPaletteInsert(kind?: PaletteBlockKind) {
        selectWorkspaceView("editor");
        if (drawerMode) {
            closeRails();
            if (kind === "link") rightRailOpen = true;
        }
        await tick();
        if (kind === "link") workspace.linkInput?.focus();
        else workspace.editor?.commands.focus();
    }

    async function onOutlineNavigate(index: number) {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.navigateToBlock(index);
    }

    async function onInspectorBlockAction() {
        selectWorkspaceView("editor");
        if (drawerMode) closeRails();
        await tick();
        workspace.editor?.commands.focus();
    }

    let markdownExportOpen = $state(false);

    function showHtmlSource() {
        workspace.previewMode = "source";
        selectWorkspaceView("preview");
    }

    function closeRails() {
        leftRailOpen = false;
        rightRailOpen = false;
        railReturn = undefined;
    }

    function focusWithoutScroll(target?: HTMLElement | null, fallback?: string) {
        const element = target?.isConnected && target.getClientRects().length
            ? target
            : fallback ? document.querySelector<HTMLElement>(fallback) : undefined;
        element?.focus({ preventScroll: true });
    }

    function restoreCanvas(restore?: () => void, target?: HTMLElement | null) {
        if (target) focusWithoutScroll(target);
        else if (presentation.active === "editor") workspace.editor?.view.focus();
        else focusWithoutScroll(undefined, ".topbar-preview");
        restore?.();
    }

    function captureCanvasPosition() {
        const scroller = document.querySelector<HTMLElement>(".canvas-view:not([hidden]) .canvas-scroll");
        if (!scroller) return () => {};
        const scrollTop = scroller.scrollTop;
        const bounds = scroller.getBoundingClientRect();
        const current = workspace.editor;
        const doc = current?.state.doc;
        let position: number | undefined;
        let offset: number | undefined;
        let anchor: HTMLElement | undefined;
        if (current && !current.isDestroyed && scroller.contains(current.view.dom)) {
            const selected = current.view.coordsAtPos(current.state.selection.from);
            if (selected.top >= bounds.top && selected.bottom <= bounds.bottom) position = current.state.selection.from;
            else {
                const editorBounds = current.view.dom.getBoundingClientRect();
                position = current.view.posAtCoords({ left: editorBounds.left + 8, top: bounds.top + 8 })?.pos;
            }
            if (position !== undefined) offset = current.view.coordsAtPos(position).top - bounds.top;
        } else {
            const blocks = "p, h1, h2, h3, pre, li, td";
            anchor = Array.from(scroller.querySelectorAll<HTMLElement>(`.preview-surface :is(${blocks}), .reading-unit :is(${blocks}), .emphasis-review .passage-text`))
                .find((element) => element.textContent?.trim() && !element.querySelector(blocks) && element.getBoundingClientRect().bottom > bounds.top && element.getBoundingClientRect().top < bounds.bottom);
            if (anchor) offset = anchor.getBoundingClientRect().top - bounds.top;
        }
        return () => {
            if (!scroller.isConnected) return;
            scroller.scrollTop = scrollTop;
            const unchanged = current && doc && (current.state.doc === doc || JSON.stringify(relationFreeDocument(current.state.doc.toJSON())) === JSON.stringify(relationFreeDocument(doc.toJSON())));
            const top = position !== undefined && current && !current.isDestroyed && unchanged
                ? current.view.coordsAtPos(position).top
                : anchor?.isConnected ? anchor.getBoundingClientRect().top : undefined;
            if (top !== undefined && offset !== undefined) scroller.scrollTop += top - scroller.getBoundingClientRect().top - offset;
        };
    }

    async function dismissRail() {
        const label = leftRailOpen ? "블록 삽입 패널" : "블록 설정 패널";
        const returnToCanvas = railReturn;
        closeRails();
        await tick();
        if (leftRailOpen || rightRailOpen) return;
        if (returnToCanvas) returnToCanvas();
        else focusWithoutScroll(undefined, `button[aria-label="${label}"]`);
    }

    async function createArticle() {
        if (workspace.draftSwitching) return;
        newArticleError = "";
        if (!(await workspace.createNewDraft())) {
            newArticleError = workspace.storageLoadError || "새 글을 열지 못했습니다. 다시 시도해 주세요.";
        }
    }

    async function toggleMarkdown(trigger: HTMLButtonElement) {
        if (workspace.isMarkdownPanelOpen) return closeMarkdown();
        if (drawerMode) closeRails();
        markdownReturnFocus = trigger;
        workspace.toggleMarkdownPanel();
        await tick();
        if (workspace.isMarkdownPanelOpen) document.querySelector<HTMLTextAreaElement>("#markdown-panel textarea")?.focus();
    }

    async function closeMarkdown() {
        const restore = captureCanvasPosition();
        const target = markdownReturnFocus;
        markdownReturnFocus = undefined;
        workspace.toggleMarkdownPanel();
        await tick();
        if (workspace.isMarkdownPanelOpen) return;
        focusWithoutScroll(target, '[aria-label="더보기 메뉴"]');
        restore();
    }

    function handleMarkdownEscape(event: KeyboardEvent) {
        if (event.key !== "Escape" || isComposingKeyEvent(event) || !workspace.isMarkdownPanelOpen) return;
        if (!(event.target instanceof Element) || !event.target.closest("#markdown-panel, #ai-candidate-review, [data-markdown-trigger]")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void closeMarkdown();
    }

    async function afterMarkdownApplied(mode: MarkdownApplyMode) {
        if (mode !== "append") return;
        selectWorkspaceView("editor");
        await tick();
        const editor = workspace.editor;
        if (editor && !workspace.isMarkdownPanelOpen) {
            editor.view.focus();
            editor.view.dispatch(editor.state.tr.scrollIntoView());
        }
    }

    function handleWindowKeydown(event: KeyboardEvent) {
        if (event.isComposing || !drawerMode || (!leftRailOpen && !rightRailOpen)) return;
        if (event.key === "Escape") {
            event.preventDefault();
            void dismissRail();
        } else if (event.key === "Tab") {
            const rail = document.getElementById(leftRailOpen ? "block-rail" : "inspector-rail");
            const targets = Array.from(rail?.querySelectorAll<HTMLElement>(
                'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), a[href]:not([tabindex="-1"]), summary, [tabindex="0"]',
            ) ?? []).filter((element) => {
                const closed = element.closest("details:not([open])");
                return element.getClientRects().length > 0 && (!closed || closed.querySelector(":scope > summary") === element);
            });
            const first = targets[0];
            const last = targets.at(-1);
            if (event.shiftKey && (document.activeElement === first || !rail?.contains(document.activeElement))) {
                event.preventDefault();
                last?.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !rail?.contains(document.activeElement))) {
                event.preventDefault();
                first?.focus();
            }
        }
    }

    setContext(WORKSPACE_CONTEXT_KEY, workspace);
</script>

<svelte:window onkeydown={handleWindowKeydown} onkeydowncapture={handleMarkdownEscape} />

<div class="app-shell" class:is-focused={presentation.focused || presentation.reading} inert={applyingUpdate}>
    <TopBar
        view={presentation.active}
        onSelectView={selectWorkspaceView}
        onShowHtmlSource={showHtmlSource}
        onExportMarkdown={() => { markdownExportOpen = true; }}
        onNewArticle={createArticle}
        onToggleMarkdown={toggleMarkdown}
        leftRailOpen={leftRailOpen}
        rightRailOpen={rightRailOpen}
        onToggleLeftRail={() => toggleRail("left")}
        onToggleRightRail={() => toggleRail("right")}
        focusMode={presentation.focused}
        onToggleFocusMode={presentation.toggleFocus}
        readingMode={presentation.reading}
        onStartReading={() => startReading()}
        onEndReading={presentation.endReading}
        onEditPurpose={openWritingPurpose}
        onOpenThoughtFragments={openThoughtFragments}
        onOpenReview={() => openReview("overview")}
    />

    {#if newArticleError}
        <div class="draft-recovery-banner" role="alert">{newArticleError}</div>
    {/if}

    {#if offline || waitingUpdate || applyingUpdate || updateError}
        <div class="offline-banner">
            <span role="status">
                {#if applyingUpdate}초안 저장 및 업데이트 중…
                {:else if waitingUpdate}새 버전을 사용할 수 있습니다.
                {:else if offline && offlineReady}오프라인 편집 중 · 일부 코드에는 기본 서식이 적용됩니다.
                {:else if offline}오프라인 · 이 브라우저에서 오프라인 편집을 준비하지 못했습니다.
                {/if}
            </span>
            {#if waitingUpdate}
                <button class="ui-btn ui-btn--outline" type="button" disabled={applyingUpdate || workspace.editorMountState !== "ready"} onclick={applyAppUpdate}>저장 후 업데이트</button>
            {/if}
            {#if updateError}<span role="alert">{updateError}</span>{/if}
        </div>
    {/if}
    {#if drawerMode && (leftRailOpen || rightRailOpen)}
        <button
            class="rail-backdrop"
            type="button"
            aria-label="패널 닫기"
            onclick={dismissRail}
        ></button>
    {/if}

    {#if workspace.invalidDraftRaw}
        <div class="draft-recovery-banner" role="alert">
            <span>
                저장된 초안을 읽지 못했습니다.
                {workspace.invalidDraftBackupKey
                    ? "원본을 브라우저 저장소에 별도로 보관했습니다."
                    : "원본을 보존하기 위해 자동 저장을 중단했습니다."}
            </span>
            <button type="button" onclick={workspace.downloadInvalidDraft}>원본 내려받기</button>
            <button
                type="button"
                disabled={!workspace.invalidDraftBackupKey && !workspace.invalidDraftDownloaded}
                onclick={workspace.resumeDraftSaving}>새 초안 저장 시작</button
            >
        </div>
    {/if}

    <div class="app-body">
        <BlockSidebar open={leftRailOpen} compact={drawerMode} onInsert={onPaletteInsert} onNavigate={onOutlineNavigate} {onPassageNavigate} {onRelationNavigate} {onRelationCompare} />

        <section class="canvas" aria-label="글쓰기 작업 영역" inert={drawerMode && (leftRailOpen || rightRailOpen)}>
            {#if workspace.isStoragePanelOpen ||
                workspace.isLlmPanelOpen ||
                workspace.isMarkdownPanelOpen}
                <div class="panel-dock">
                    {#if workspace.isStoragePanelOpen}
                        <StoragePanel
                            bind:presetName={workspace.presetName}
                            bind:renameDraft={workspace.renameDraft}
                            presetState={workspace.presetState}
                            presetStateLabel={workspace.presetStateLabel}
                            presets={workspace.presets}
                            draftHistory={workspace.draftHistory}
                            draftHistoryState={workspace.draftHistoryState}
                            draftHistoryStateLabel={workspace.draftHistoryStateLabel}
                            loadError={workspace.storageLoadError}
                            renameTarget={workspace.renameTarget}
                            onClose={() => (workspace.isStoragePanelOpen = false)}
                            onPresetNameInput={workspace.clearPresetState}
                            onSavePreset={workspace.saveCurrentPreset}
                            onApplyPreset={workspace.applyPreset}
                            onBeginPresetRename={workspace.beginPresetRename}
                            onSavePresetRename={workspace.savePresetRename}
                            onDeletePreset={workspace.deletePreset}
                            onSaveDraftHistory={() =>
                                workspace.saveDraftHistorySnapshot({ automatic: false })}
                            onRestoreDraftHistory={workspace.restoreDraftHistorySnapshot}
                            onBeginDraftHistoryRename={workspace.beginDraftHistoryRename}
                            onSaveDraftHistoryRename={workspace.saveDraftHistoryRename}
                            onDeleteDraftHistory={workspace.deleteDraftHistory}
                            onCancelRename={workspace.cancelRename}
                            presetDateLabel={workspace.presetDateLabel}
                            draftHistoryName={workspace.draftHistoryName}
                            draftHistorySummary={workspace.draftHistorySummary}
                        />
                    {/if}

                    {#if workspace.isLlmPanelOpen}
                        <LLMPanel
                            bind:llmModel={workspace.llmModel}
                            llmModelAuthor={workspace.llmModelAuthor}
                            llmModelAuthors={workspace.llmModelAuthors}
                            bind:llmApiKey={workspace.llmApiKey}
                            bind:llmUserPrompt={workspace.llmUserPrompt}
                            isLlmModelAutocompleteOpen={workspace.isLlmModelAutocompleteOpen}
                            activeLlmModelAutocompleteOptions={workspace.activeLlmModelAutocompleteOptions}
                            isOpenRouterTopWeeklyOnly={workspace.isOpenRouterTopWeeklyOnly}
                            openRouterModelState={workspace.openRouterModelState}
                            openRouterModelStateLabel={workspace.openRouterModelStateLabel}
                            llmApiKeyPlaceholder={workspace.llmApiKeyPlaceholder}
                            llmGenerationState={workspace.llmGenerationState}
                            llmGenerationStateLabel={workspace.llmGenerationStateLabel}
                            isLlmGenerateDisabled={workspace.isLlmGenerateDisabled}
                            onSelectModelAuthor={workspace.setLlmModelAuthor}
                            onInputModel={workspace.updateLlmModel}
                            onSelectModel={workspace.selectLlmModel}
                            onFocusModelInput={workspace.openLlmModelAutocomplete}
                            onBlurModelInput={workspace.closeLlmModelAutocompleteSoon}
                            onCloseModelAutocomplete={workspace.closeLlmModelAutocomplete}
                            onSetOpenRouterTopWeeklyOnly={workspace.setOpenRouterTopWeeklyOnly}
                            onRefreshModels={workspace.refreshOpenRouterModels}
                            onInputApiKey={workspace.markLlmInputChanged}
                            onChangeApiKey={workspace.refreshOpenRouterModels}
                            onInputPrompt={workspace.markLlmInputChanged}
                            onGenerate={workspace.generateMarkdownWithLlm}
                            onStop={workspace.stopLlmGeneration}
                            onClose={workspace.closeLlmPanel}
                        />
                    {/if}

                    {#if workspace.isMarkdownPanelOpen}
                        <MarkdownPanel onclose={closeMarkdown} onapplied={afterMarkdownApplied} />
                    {/if}
                    {#if (workspace.isLlmPanelOpen || workspace.isMarkdownPanelOpen) && workspace.aiCandidate}
                        <AiCandidateReview />
                    {/if}
                </div>
            {/if}

            <EditorCanvas hidden={presentation.reading || presentation.active !== "editor"} {onSourceRequest} {onRelationRequest} onStoreThoughtFragment={storeSelectedThoughtFragment} {relationReview} {readingNoteReview} onReadingNoteClose={closeReadingNoteReview} onRead={() => startReading()} onEditPurpose={openWritingPurpose} {onRelationNavigate} onReviewClose={closeRelationReview} layoutRevision={(presentation.focused ? 1 : 0) + (relationReview ? 2 : 0) + (readingNoteReview ? 4 : 0) + (fragmentsDocked ? 8 : 0)} />
            <PreviewCanvas hidden={presentation.reading || presentation.active !== "preview"} {onEmphasisNavigate} />
            {#if presentation.readingOpened}
                {#await import("#lib/components/ReadingExperiment.svelte")}
                    {#if presentation.reading}<p class="canvas-notice" role="status">읽어보기 화면을 여는 중</p>{/if}
                {:then { default: ReadingExperiment }}
                    <ReadingExperiment hidden={!presentation.reading} notesRequest={presentation.readingNotesRequest} onPresented={focusReading} onExit={presentation.endReading} onNavigate={onReadingNoteNavigate} onEditPurpose={openWritingPurpose} onFragmentNavigate={onThoughtFragmentNavigate} />
                {:catch}
                    {#if presentation.reading}<p class="canvas-notice is-error" role="alert">읽어보기 화면을 열지 못했습니다.</p>{/if}
                {/await}
            {/if}

            {#if workspace.codeLineContextMenu}
                <div
                    class="code-line-context-menu"
                    role="menu"
                    tabindex="-1"
                    aria-label={`코드 ${workspace.codeLineRangeLabel(
                        workspace.codeLineContextMenu.range,
                    )}`}
                    style={`left:${workspace.codeLineContextMenu.x}px;` +
                        `top:${workspace.codeLineContextMenu.y}px`}
                    bind:this={workspace.codeLineContextMenuElement}
                    onpointerdown={(event) => event.stopPropagation()}
                >
                    <span class="code-line-context-title">
                        {workspace.codeLineRangeLabel(workspace.codeLineContextMenu.range)}
                    </span>
                    {#each workspace.codeLineMarkers as marker (marker)}
                        <button
                            class:active={workspace.codeLineContextMenuActive(marker)}
                            type="button"
                            role="menuitem"
                            onclick={() => workspace.toggleCodeLineMarker(marker)}
                        >
                            {workspace.codeLineMarkerLabel(marker)}
                        </button>
                    {/each}
                </div>
            {/if}
        </section>

        <InspectorPanel open={rightRailOpen && !fragmentsDocked} compact={drawerMode || fragmentsDocked} {sourceRequest} {relationRequest} {reviewRequest} {onSourceNavigate} {onRelationNavigate} {onRelationCompare} onBlockAction={onInspectorBlockAction} onReadingNotes={() => startReading(true)} />
        <ThoughtFragmentsDialog open={thoughtFragmentsOpen} selectionStored={thoughtSelectionStored} dockAvailable={!compact} docked={fragmentsDocked} onToggleDock={toggleThoughtFragmentsDock} onClose={closeThoughtFragments} onInserted={afterThoughtFragmentInserted} onNavigate={onThoughtFragmentNavigate} />
    </div>

    <CopyRecovery />
    {#if copiedOutputRequested}
        {#await import("#lib/components/CopiedOutputDialog.svelte")}
            {#if workspace.isCopiedOutputOpen}<p class="canvas-notice" role="status">복사 결과를 여는 중</p>{/if}
        {:then { default: CopiedOutputDialog }}
            <CopiedOutputDialog />
        {:catch}
            {#if workspace.isCopiedOutputOpen}
                <div class="canvas-notice is-error" role="alert">
                    <span>복사 결과를 열지 못했습니다.</span>
                    <button class="ui-btn ui-btn--outline" type="button" onclick={workspace.closeCopiedOutput}>닫기</button>
                </div>
            {/if}
        {/await}
    {/if}
    <MarkdownExportDialog bind:open={markdownExportOpen} />
    <WritingPurposeDialog open={writingPurposeOpen} onClose={closeWritingPurpose} />
</div>

<style>
    .offline-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        padding: 6px 16px;
        background: var(--panel-2);
        font-size: 0.84rem;
    }

    .draft-recovery-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin: 12px 12px 0;
        padding: 12px;
        border: 1px solid #fcd34d;
        border-radius: var(--radius);
        background: #fffbeb;
        color: #78350f;
        font-size: 0.84rem;
    }

    .draft-recovery-banner button {
        padding: 6px 10px;
        border: 1px solid currentColor;
        border-radius: var(--radius-sm);
        background: transparent;
        color: inherit;
        font-weight: 600;
        cursor: pointer;
    }

    .draft-recovery-banner button:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .code-line-context-menu {
        position: fixed;
        z-index: 95;
        display: grid;
        min-width: 176px;
        gap: 4px;
        padding: 7px;
        border: 1px solid var(--line);
        border-radius: var(--radius);
        background: var(--surface);
        box-shadow: var(--shadow-pop);
    }

    .code-line-context-title {
        padding: 5px 7px 4px;
        color: var(--muted);
        font-size: 0.72rem;
        line-height: 1.2;
    }

    .code-line-context-menu button {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        min-height: 32px;
        padding: 0 9px;
        border: 1px solid transparent;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--text);
        font-size: 0.84rem;
        font-weight: 550;
        cursor: pointer;
    }

    .code-line-context-menu button:hover,
    .code-line-context-menu button.active {
        border-color: var(--accent-line);
        background: var(--accent-soft);
        color: var(--accent-strong);
    }
</style>
