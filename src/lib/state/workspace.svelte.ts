import { onDestroy, onMount, tick, untrack } from "svelte";
import { createArticleEditorMount } from "#lib/state/editor-mount.ts";

import type { Editor, JSONContent } from "@tiptap/core";
import {
  selectedBlockInfo,
  selectedBlockTarget,
  setSelectedBlockAppearance as updateBlockAppearance,
  isPaletteBlockKind,
  type PaletteBlockKind,
} from "#lib/editor/block-inspector.ts";
import { selectedTopLevelBlockRange } from "#lib/editor/block-selection.ts";
import {
  availableBlockActions,
  applyBlockAction,
  type BlockAction,
} from "#lib/editor/block-actions.ts";
import type { BlockAppearance } from "#lib/editor/block-appearance.ts";
import { readPaletteDragKind, endPaletteDrag } from "#lib/editor/palette-drag.ts";
import { readSelectionTextStyle } from "#lib/editor/selection-text-style.ts";
import {
  readSelectionReadingIntent,
  setSelectionReadingIntent,
} from "#lib/editor/reading-intent.ts";
import type { ReadingIntent } from "#lib/editor/reading-intent-format.ts";
import { normalizeReadingLayout, type ReadingLayout } from "#lib/editor/reading-layout.ts";
import {
  readSelectionSentenceSource,
  readSelectionSourceReview,
  setSelectionSentenceSource,
  setSelectionSourceReviewed,
} from "#lib/editor/sentence-source.ts";
import type { SentenceSource } from "#lib/editor/sentence-source-format.ts";
import { createDocumentSourceReader } from "#lib/editor/document-sources.ts";
import {
  activeReadingPassage,
  createReadingPassageReader,
  navigateReadingPassage,
  type ReadingPassage,
} from "#lib/editor/reading-path.ts";
import {
  createEmphasisReviewReader,
  navigateEmphasisPassage,
  type EmphasisPassage,
} from "#lib/editor/emphasis-review.ts";
import {
  createSentenceRelationReader,
  type RelationAnchor,
} from "#lib/editor/sentence-relations.ts";
import {
  isSentenceRelationKind,
  normalizeCustomRelationLabel,
  type SentenceRelationKind,
} from "#lib/editor/sentence-relations-format.ts";
import {
  createSentenceRelationTransaction,
  mapSelectedRelationPassage,
  navigateRelationAnchor,
  removeSentenceRelationTransaction,
  selectedRelationPassage,
  type SelectedRelationPassage,
} from "#lib/editor/sentence-relation-commands.ts";
import { closeHistory } from "@tiptap/pm/history";
import { createReadingExperimentState } from "./reading-experiment.svelte.ts";
import { createWritingPurposeState } from "./writing-purpose.svelte.ts";
import { createThoughtFragmentsState } from "./thought-fragments.svelte.ts";
import {
  restoreClickedTextblockSelection,
  restoreRepeatedTextblockSelection,
} from "#lib/editor/selection-focus.ts";
import {
  copiedOutputChanges,
  createCopiedOutput,
  readCopiedOutput,
  type CopiedOutput,
} from "#lib/editor/copied-output.ts";
import { copyDcHtml, copyPlainText } from "#lib/dc/clipboard.ts";
import { exportDocumentToPlainText } from "#lib/dc/export-plain-text.ts";
import {
  clearWritingDefaults,
  defaultWritingPreferences,
  normalizeWritingAppearance,
  readWritingDefaults,
  writeWritingDefaults,
  writingBodyFontSizes,
  writingCodeFontSizes,
  writingDefaultsStorageKey,
  type WritingAppearance,
} from "#lib/editor/writing-defaults.ts";
import {
  documentOutline,
  activeOutlineIndex,
  navigateToBlock,
} from "#lib/editor/document-outline.ts";

import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";

import { NodeSelection, TextSelection } from "@tiptap/pm/state";

import type { EditorView } from "@tiptap/pm/view";

import { defaultProseFontFamily } from "#lib/dc/font-stacks.ts";

import { sanitizeReadableTextColor } from "#lib/dc/sanitize-style.ts";
import { createEditorDocumentReader, snapshotJson } from "#lib/editor/document-snapshot.ts";
import { documentTextColors } from "#lib/dc/document-colors.ts";

import {
  defaultDcExportStructure,
  createDcExportSession,
  type DcDocumentTheme,
  type DcExportOptions,
} from "#lib/dc/export-document.ts";

import {
  writingTemplates,
  createWritingTemplate,
  type WritingTemplateId,
} from "#lib/editor/writing-templates.ts";
import {
  createDraftRepository,
  draftTitle,
  draftWorkspaceSignalKey,
  type DraftListItem,
  type DraftRepository,
  type DraftView,
} from "#lib/editor/draft-repository.ts";
import { pendingDraftExits, stageDraftExit } from "#lib/editor/draft-exit.ts";
import { EditorState } from "@tiptap/pm/state";
import { createDraftFile, readDraftFile } from "#lib/editor/draft-file.ts";
import { downloadTextFile } from "#lib/dc/download-file.ts";
import {
  createWorkspaceBackup,
  planPresetRestore,
  readWorkspaceBackup,
  type BackupContents,
  type BackupSelection,
} from "#lib/editor/workspace-backup.ts";
import {
  prepareMarkdownImportDocument,
  type MarkdownApplyMode,
} from "#lib/editor/markdown-import-validation.ts";
import { defaultHeroBlockLabel } from "#lib/editor/hero-block.ts";
import {
  DocumentPreferencesStep,
  appendDocumentContent,
  recordDocumentPreferencesChange,
  replaceDocumentWithPreferences,
} from "#lib/editor/document-replacement.ts";
import { sampleDocument } from "#lib/editor/sample-document.ts";

import {
  defaultLanguage,
  defaultTheme,
  isSupportedLanguage,
  supportedLanguageGroups,
  supportedLanguages,
  supportedThemes,
  type DcLanguageId,
  type DcThemeId,
} from "#lib/highlighter/catalog.ts";

import {
  calloutKindFromNodeName,
  calloutNodeNameByKind,
  defaultCalloutLabel,
  calloutNodeNames,
  type CalloutKind,
} from "#lib/editor/callout.ts";

import {
  defaultCalloutToneColor,
  defaultCalloutToneColors,
  normalizeCalloutToneColor,
} from "#lib/editor/callout-palette.ts";

import {
  createEditorCommandAdapter,
  editableHrefNodeTargetFromResolvedPos,
  findTutorialBlockTargetFromResolvedPos,
  hrefFromAttributes,
  isEditableHrefNodeName,
  selectedLinkHref,
} from "#lib/editor/command-adapter.ts";
import { isComposingKeyEvent } from "#lib/editor/keyboard-shortcuts.ts";

import {
  createDraftSnapshot,
  createSnapshotId,
  draftStorageKey,
  maxDraftHistoryCount,
  maxSavedDraftCount,
  isManualDraftSnapshot,
  parseDraftSnapshot,
  readDraftSnapshot,
  type DraftHistorySnapshot,
  type DraftPreferences,
} from "#lib/editor/draft-storage.ts";

import {
  ctaGroupLayoutOptions,
  normalizeCtaGroupLayout,
  type CtaGroupLayout,
} from "#lib/editor/cta-group.ts";

import { normalizeEditableLinkHref } from "#lib/editor/link.ts";

import { llmAuthoringPrompt } from "#lib/editor/llm-authoring-prompt.ts";

import {
  fallbackOpenRouterModelIds,
  type OpenRouterModelOption,
} from "#lib/editor/llm-generation.ts";

import { reviewMarkdownImport } from "#lib/editor/markdown-import.ts";

import {
  codeLineRangeContains,
  codeLineRangeLabel,
  selectedCodeLineRangeFromOffsets,
  type CodeLineRange,
} from "#lib/editor/code-line-range.ts";

import {
  normalizeQuoteStyle,
  quoteStyleOptions,
  type QuoteStyle,
} from "#lib/editor/quote-style.ts";

import { defaultSummaryBoxLabel } from "#lib/editor/summary-box.ts";

import { normalizeTutorialStepNumber } from "#lib/editor/tutorial-block.ts";

import { normalizeCodeFilename } from "#lib/highlighter/code-block-metadata.ts";

import {
  maxHighlightLineNumber,
  normalizeHighlightLines,
} from "#lib/highlighter/highlight-lines.ts";

import {
  createPresetSnapshot,
  deletePresetSnapshot,
  readPresetSnapshots,
  readPresetSnapshotsForUpdate,
  renamePresetSnapshot,
  writePresetSnapshots,
  type PresetSnapshot,
} from "#lib/editor/preset-storage.ts";

import {
  copyDcPreview,
  copyPngWithFallback,
  copyPlainTextWithState,
  copyRenderedHtml,
  createCopyFeedbackController,
  createCopyTaskController,
  type CopyTaskChannel,
  type PreviewPublication,
  type PublicationSnapshot,
  type RenderedPublication,
  createWorkspacePreviewRenderer,
} from "#lib/state/workspace-export.ts";
import { createLlmRequestController, type LlmGenerationState } from "#lib/state/llm-request.ts";
import {
  autocompleteOpenRouterModels,
  createLlmModelController,
  listOpenRouterModelAuthors,
  type OpenRouterModelState,
} from "#lib/state/llm-models.ts";
import {
  createDraftPersistenceController,
  draftFingerprint,
  type DraftConflictAction,
  type DraftConflictReview,
  type DraftConflictToken,
  type DraftSaveState,
} from "#lib/state/draft-persistence.ts";
import { createDraftHistoryController, draftHistoryFingerprint } from "#lib/state/draft-history.ts";
import { createPresetController } from "#lib/state/preset-controller.ts";

export function createWorkspaceState() {
  let bodyFontFamily = $state<string>(defaultProseFontFamily);

  let selectionFontFamily = $state<string>(defaultProseFontFamily);

  const defaultBodyFontSize = defaultWritingPreferences.bodyFontSize;

  const defaultCodeFontSize = defaultWritingPreferences.codeFontSize;

  const bodySizes = writingBodyFontSizes;

  const codeSizes = writingCodeFontSizes;

  const emptyDocument: JSONContent = {
    type: "doc",
    content: [{ type: "paragraph" }],
  };

  const draftHistoryAutoIntervalMs = 30_000;

  const previewRenderDebounceMs = 90;

  const draftPersistDebounceMs = 450;

  const documentThemes: { label: string; value: DcDocumentTheme }[] = [
    { label: "깔끔한 글", value: "cleanEditorial" },
    { label: "밝은 글", value: "lightLecture" },
    { label: "어두운 글", value: "darkEditorial" },
  ];

  const editorThemeColorSafety = documentTextColors;

  const swatches = [
    { label: "짙은 회색", color: "oklch(23.39% 0.012 255.51)" },
    { label: "파랑", color: "oklch(56.77% 0.154 252.96)" },
    { label: "초록", color: "oklch(50.61% 0.142 146.57)" },
    { label: "주황", color: "oklch(57.8% 0.18 31.88)" },
    { label: "보라", color: "oklch(47.55% 0.145 302.98)" },
  ];

  const readableTextSwatches = $derived.by(() => {
    const safety = editorThemeColorSafety[documentTheme];
    return swatches.map((swatch) => ({
      ...swatch,
      color: sanitizeReadableTextColor(swatch.color, safety.background, safety.fallback),
    }));
  });

  const calloutColorOptions: {
    label: string;
    kind: CalloutKind;
    color: string;
  }[] = [
    { label: "초록", kind: "tip", color: defaultCalloutToneColors.tip },
    { label: "노랑", kind: "warning", color: defaultCalloutToneColors.warning },
    { label: "파랑", kind: "reference", color: defaultCalloutToneColors.reference },
    { label: "보라", kind: "emphasis", color: defaultCalloutToneColors.emphasis },
    { label: "빨강", kind: "failure", color: defaultCalloutToneColors.failure },
    { label: "분홍", kind: "rebuttal", color: defaultCalloutToneColors.rebuttal },
  ];

  type ToolPanelId = "blocks" | "code" | "style";

  type EditableBlockLabelTarget = {
    type: string;
    pos: number;
    fallback: string;
    attrName: "label" | "number" | "title";
  };

  type TutorialBlockTarget = {
    pos: number;
  };

  type RenameTarget = { kind: "preset"; id: string } | { kind: "draft"; id: string };

  type CodeLineMarker = "highlightLines" | "additionLines" | "deletionLines";

  type CodeLineContextMenu = {
    x: number;
    y: number;
    range: CodeLineRange;
    pos: number;
  };

  const codeLineMarkers: CodeLineMarker[] = ["highlightLines", "additionLines", "deletionLines"];

  let editorHost = $state<HTMLDivElement>();

  let editor = $state<Editor>();
  let documentReplacementVersion = $state(0);

  let blockLabelInput = $state<HTMLInputElement>();

  let codeFilenameInput = $state<HTMLInputElement>();

  let linkInput = $state<HTMLInputElement>();

  const readDocument = createEditorDocumentReader();
  let documentSnapshot = $state.raw(snapshotJson(structuredClone(sampleDocument)));
  const documentJson = $derived(documentSnapshot.toJSON());
  let lastEditorDocument: Editor["state"]["doc"] | undefined;

  let language = $state<DcLanguageId>(defaultLanguage);

  let theme = $state<DcThemeId>("github-light");

  let bodyFontSize = $state(defaultBodyFontSize);

  let selectionFontSize = $state(defaultBodyFontSize);

  let quoteStyle = $state<QuoteStyle>("literary");

  let ctaGroupLayout = $state<CtaGroupLayout>("horizontal");

  let activeCalloutKind = $state<CalloutKind>("tip");

  let activeCalloutColor = $state(defaultCalloutToneColor("tip"));

  let codeFontSize = $state(defaultCodeFontSize);

  let codeLineHighlights = $state("");

  let codeAdditionLines = $state("");

  let codeDeletionLines = $state("");

  let codeFilename = $state("");

  let showLineNumbers = $state(false);

  let documentTheme = $state<DcDocumentTheme>("cleanEditorial");
  let readingLayout = $state<ReadingLayout>("balanced");
  let rememberedWritingAppearance = $state<WritingAppearance>();
  let writingDefaultsStatus = $state<"idle" | "saved" | "cleared" | "error">("idle");
  let selectionToolbarAction = $state({ revision: 0, dismiss: false });
  let editorSelectionRevision = $state(0);
  let pendingSentenceRelation = $state.raw<{
    kind: SentenceRelationKind;
    label?: string;
    passage: SelectedRelationPassage;
  }>();
  let sentenceRelationError = $state("");

  let previewOutput = $state.raw<PreviewPublication>();
  const previewArticle = $derived(previewOutput?.article);
  const html = $derived(previewArticle?.toHtml() ?? "");
  let previewVisible = $state(false);
  let previewJustOpened = false;
  let firstPreviewStarted: number | undefined;
  let firstPreviewMeasured = false;

  let isRendering = $state(false);
  let previewError = $state("");
  let editorMountState = $state<"idle" | "loading" | "ready" | "error">("idle");
  let editorTransferTooLarge = $state(false);
  let retryEditorMount: (() => Promise<void>) | undefined;

  let previewMode = $state<"rendered" | "source">("rendered");

  let copyState = $state<"idle" | "copied" | "error" | "render-error">("idle");
  let failedCopyOutput = $state.raw<RenderedPublication>();
  let lastCopiedOutput = $state.raw<CopiedOutput>();
  let copiedOutputPersisted = $state(true);
  let copiedOutputError = $state("");
  let isCopiedOutputOpen = $state(false);
  let copiedOutputInitialView = $state<"current" | "returned">("current");
  let savedOutputCopyState = $state<"idle" | "copied" | "error" | "render-error">("idle");
  let activeCopyChannel = $state<CopyTaskChannel | null>(null);

  let sourceCopyState = $state<"idle" | "copied" | "error" | "render-error">("idle");

  let isLinkPanelOpen = $state(false);

  let linkDraft = $state("");

  let linkError = $state(false);

  let isMarkdownPanelOpen = $state(false);

  let markdownDraft = $state("");
  let aiCandidate = $state("");
  let aiCandidateBusy = $state(false);
  let aiCandidateError = $state("");

  let markdownImportError = $state("");
  type MarkdownReview = {
    source: string;
    document?: ProseMirrorNode;
    entries: ReturnType<typeof reviewMarkdownImport>["entries"];
  };
  let markdownReview = $state.raw<MarkdownReview>();
  let markdownApplying = $state(false);

  let llmPromptCopyState = $state<"idle" | "copied" | "error" | "render-error">("idle");

  let isLlmPanelOpen = $state(false);

  const fallbackLlmModels = fallbackOpenRouterModelIds.map((id) => ({ id, name: id }));

  let llmApiKey = $state("");

  let llmModel = $state("");

  let llmModelAuthor = $state("");

  let llmUserPrompt = $state("");

  let openRouterModels = $state<OpenRouterModelOption[]>([]);

  let isOpenRouterTopWeeklyOnly = $state(true);

  let isLlmModelAutocompleteOpen = $state(false);

  let openRouterModelState = $state<OpenRouterModelState>("idle");

  let openRouterModelError = $state("");

  let llmGenerationState = $state<LlmGenerationState>("idle");

  let llmGenerationInFlight = $state(false);

  let llmGenerationError = $state("");

  let isStoragePanelOpen = $state(false);
  let storageLoadError = $state("");

  let activeToolPanel = $state<ToolPanelId | null>(null);

  let blockLabelDraft = $state("");

  let blockLabelTarget = $state<EditableBlockLabelTarget | null>(null);

  let tutorialBlockTarget = $state<TutorialBlockTarget | null>(null);

  let presetName = $state("");

  let presets = $state<PresetSnapshot[]>([]);

  let presetState = $state<"idle" | "saved" | "error" | "full">("idle");

  let draftHistory = $state.raw<DraftHistorySnapshot[]>([]);
  let draftList = $state.raw<DraftListItem[]>([]);
  let activeDraftId = $state<string>();
  let draftSwitching = $state(false);
  let draftRepository: DraftRepository | undefined;
  let draftChannel: BroadcastChannel | undefined;
  let listTurn = 0;
  let copyTurn = 0;

  let draftHistoryState = $state<"idle" | "saved" | "error" | "full">("idle");

  let renameTarget = $state<RenameTarget | null>(null);

  let renameDraft = $state("");

  let calloutColorInput = $state<HTMLInputElement>();

  let codeLineContextMenu = $state<CodeLineContextMenu | null>(null);

  let codeLineContextMenuElement = $state<HTMLDivElement>();

  let editorSignal = $state(0);

  let selectionControlsFingerprint = "";
  let blockLabelFingerprint = "";

  let canPersistDraft = $state(false);
  let draftSaveState = $state<DraftSaveState>("idle");
  let draftLastSavedAt = $state("");
  let invalidDraftRaw = $state("");
  let invalidDraftBackupKey = $state("");
  let invalidDraftDownloaded = $state(false);

  const exportSession = createDcExportSession();
  const readDocumentSources = createDocumentSourceReader();
  const readReadingPassages = createReadingPassageReader();
  const readEmphasisReview = createEmphasisReviewReader();
  const readSentenceRelations = createSentenceRelationReader();
  const readingExperiment = createReadingExperimentState({
    editor: () => {
      void documentSnapshot;
      return editor;
    },
    exportOptions,
    render: (document, options) => exportSession.exportDocument(document, options),
  });
  const writingPurpose = createWritingPurposeState({
    editor: () => {
      void documentSnapshot;
      return editor;
    },
  });
  const thoughtFragments = createThoughtFragmentsState({
    editor: () => {
      void documentSnapshot;
      return editor;
    },
    language: () => language,
  });

  $effect(() => {
    void documentReplacementVersion;
    untrack(() => {
      pendingSentenceRelation = undefined;
      sentenceRelationError = "";
    });
  });
  const copyFeedback = createCopyFeedbackController();
  const copyTasks = createCopyTaskController((channel) => {
    activeCopyChannel = channel;
  });
  const llmRequest = createLlmRequestController({
    getDraft: () => markdownDraft,
    applyResult(result) {
      if (markdownDraft) {
        aiCandidate = result.markdown;
        aiCandidateError = "";
        return;
      }
      markdownDraft = result.markdown;
      resetMarkdownImportState();
      isMarkdownPanelOpen = true;
      isStoragePanelOpen = false;
      if (result.completionState === "complete") isLlmPanelOpen = false;
      prepareMarkdownReview();
    },
    setState(value) {
      llmGenerationState = value;
    },
    setError(value) {
      llmGenerationError = value;
    },
    setInFlight(value) {
      llmGenerationInFlight = value;
    },
  });
  const llmModels = createLlmModelController({
    getPublicStorage: draftStorage,
    getApiKey: () => llmApiKey,
    getTopWeeklyOnly: () => isOpenRouterTopWeeklyOnly,
    setModels(value) {
      openRouterModels = value;
      if (llmModelAuthor && !llmModelAuthors.some((author) => author.id === llmModelAuthor)) {
        llmModelAuthor = "";
      }
    },
    setState(value) {
      openRouterModelState = value;
    },
    setError(value) {
      openRouterModelError = value;
    },
    setAutocompleteOpen(value) {
      isLlmModelAutocompleteOpen = value;
    },
  });
  const draftPersistence = createDraftPersistenceController({
    debounceMs: draftPersistDebounceMs,
    getRepository: () => draftRepository,
    getCurrent: currentDraftData,
    canPersist: () => canPersistDraft,
    onChanged(id, saved) {
      announceDraftChange(id, saved ? "draft" : "history");
      if (saved) void refreshDraftList();
      else void draftHistoryController.refresh(id);
    },
    setState(value) {
      draftSaveState = value;
    },
    setSavedAt(value) {
      draftLastSavedAt = value;
    },
    onSaved: maybeSaveAutomaticDraftHistory,
  });
  const draftHistoryController = createDraftHistoryController({
    autoIntervalMs: draftHistoryAutoIntervalMs,
    getRepository: () => draftRepository,
    getDraftId: () => activeDraftId,
    getCurrent: currentDraftData,
    onChanged: (id) => announceDraftChange(id, "history"),
    setHistory(value) {
      draftHistory = value;
    },
    setState(value) {
      draftHistoryState = value;
    },
  });
  const presetController = createPresetController({
    getStorage: draftStorage,
    getName: () => presetName,
    getCurrent: () => ({ document: documentJson, preferences: currentDraftPreferences() }),
    cloneDocument: cloneDocumentContent,
    clonePreferences: cloneDraftPreferences,
    checkpointBeforeReplacement: checkpointCurrentDraftBeforeReplacement,
    applySnapshot(preset) {
      replaceEditorDocument(preset.document, preset.preferences);
    },
    setPresets(value) {
      presets = value;
    },
    setState(value) {
      presetState = value;
    },
    clearName() {
      presetName = "";
    },
  });
  const editorCommands = createEditorCommandAdapter({
    getEditor: () => editor,
    onCommand: refreshEditorState,
    onCalloutRetarget(kind, pos, label) {
      syncBlockLabelTarget({
        type: calloutNodeNameByKind[kind],
        pos,
        fallback: defaultCalloutLabel(kind),
        attrName: "label",
        label,
      });
    },
  });
  const previewRenderer = createWorkspacePreviewRenderer({
    debounceMs: previewRenderDebounceMs,
    renderDocument: exportSession.renderSnapshot,
    setOutput(value) {
      previewOutput = value;
    },
    setIsRendering(value) {
      isRendering = value;
    },
    setError(value) {
      previewError = value;
    },
  });

  const htmlSize = $derived(`${Math.ceil((previewArticle?.bytes ?? 0) / 1024)}KB`);

  const copyLabel = $derived(
    activeCopyChannel === "preview" ? "복사 중" : copyState === "copied" ? "복사됨" : "디씨 복사",
  );

  const isCopyDisabled = $derived.by(() => {
    if (activeCopyChannel || editorMountState !== "ready" || (previewVisible && isRendering))
      return true;
    return documentSnapshot.isEmpty;
  });

  const sourceCopyLabel = $derived(
    activeCopyChannel === "source"
      ? "복사 중"
      : sourceCopyState === "copied"
        ? "복사됨"
        : "원문 복사",
  );

  const documentThemeLabel = $derived(
    documentThemes.find((item) => item.value === documentTheme)?.label ?? "밝은 글",
  );

  const presetStateLabel = $derived(
    presetState === "saved"
      ? "저장됨"
      : presetState === "error"
        ? "저장 실패"
        : presetState === "full"
          ? "프리셋은 30개까지 보관합니다. 기존 프리셋을 삭제한 뒤 저장해 주세요."
          : `${presets.length}개`,
  );

  const draftHistoryStateLabel = $derived(
    draftHistoryState === "saved"
      ? "저장됨"
      : draftHistoryState === "error"
        ? "저장 실패"
        : draftHistoryState === "full"
          ? "보관 초안은 30개까지 저장합니다. 기존 보관본을 삭제한 뒤 저장해 주세요."
          : `보관 ${draftHistory.filter((item) => !item.recovery && isManualDraftSnapshot(item)).length}/${maxSavedDraftCount} · 자동 ${draftHistory.filter((item) => !item.recovery && !isManualDraftSnapshot(item)).length}/${maxDraftHistoryCount}`,
  );

  const lineRangeHelp = `1-${maxHighlightLineNumber.toLocaleString()} 사이 숫자와 쉼표, 범위만 입력`;

  const codeLineHighlightsInvalid = $derived(isLineRangeInputInvalid(codeLineHighlights));

  const codeAdditionLinesInvalid = $derived(isLineRangeInputInvalid(codeAdditionLines));

  const codeDeletionLinesInvalid = $derived(isLineRangeInputInvalid(codeDeletionLines));

  const llmPromptCopyLabel = $derived(
    llmPromptCopyState === "copied"
      ? "복사됨"
      : llmPromptCopyState === "error"
        ? "복사 실패"
        : "가이드",
  );

  const llmModelCatalog = $derived(
    openRouterModels.length > 0 ? openRouterModels : fallbackLlmModels,
  );

  const llmModelAuthors = $derived(listOpenRouterModelAuthors(llmModelCatalog));

  const activeLlmModelAutocompleteOptions = $derived(
    autocompleteOpenRouterModels(
      llmModelCatalog,
      llmModel,
      llmModelAuthor,
      openRouterModels.length === 0 || isOpenRouterTopWeeklyOnly,
    ),
  );

  const llmGenerationStateLabel = $derived(
    llmGenerationState === "loading"
      ? "생성 중"
      : llmGenerationState === "stale"
        ? "이전 요청 응답 대기"
        : llmGenerationState === "ready"
          ? aiCandidate
            ? "AI 원고를 후보에 보관함"
            : "Markdown에 넣음"
          : llmGenerationState === "incomplete"
            ? llmGenerationError
            : llmGenerationState === "error"
              ? llmGenerationError || "요청 실패"
              : llmGenerationState === "cancelled"
                ? "생성을 중단했습니다."
                : "대기",
  );

  const isLlmGenerateDisabled = $derived(
    llmGenerationInFlight ||
      Boolean(aiCandidate) ||
      draftSwitching ||
      !llmApiKey.trim() ||
      !llmModel.trim() ||
      !llmUserPrompt.trim(),
  );

  const openRouterModelStateLabel = $derived(
    openRouterModelState === "loading"
      ? "모델 불러오는 중"
      : openRouterModelState === "loaded"
        ? isOpenRouterTopWeeklyOnly
          ? `주간 인기 ${openRouterModels.length.toLocaleString()}개`
          : `${openRouterModels.length.toLocaleString()}개 불러옴`
        : openRouterModelState === "fallback"
          ? `공개 목록 ${openRouterModels.length.toLocaleString()}개`
          : openRouterModelState === "error"
            ? openRouterModelError || "모델 불러오기 실패"
            : isOpenRouterTopWeeklyOnly
              ? "주간 인기 대기"
              : "모델 목록 대기",
  );

  $effect(() => {
    if (typeof window !== "undefined" && codeLineContextMenu) {
      window.requestAnimationFrame(() => codeLineContextMenuElement?.focus());
    }
  });

  function draftStorage() {
    try {
      return typeof window === "undefined" ? undefined : window.localStorage;
    } catch {
      return undefined;
    }
  }

  function exportDraftFile() {
    try {
      const file = createDraftFile(
        documentJson,
        currentDraftPreferences(),
        markdownDraft,
        aiCandidate,
      );
      downloadTextFile(file.filename, file.content, "application/json");
      return { error: false, message: "초안 파일 저장을 시작했습니다." };
    } catch (error) {
      return {
        error: true,
        message: error instanceof Error ? error.message : "파일을 저장하지 못했습니다.",
      };
    }
  }

  async function loadBackupHistory(id: string) {
    if (!draftRepository) throw new Error("초안 저장소를 열지 못했습니다.");
    return (await draftRepository.history(id)).map((snapshot) => ({
      id: snapshot.id,
      name: draftHistoryName(snapshot),
      updatedAt: snapshot.updatedAt,
    }));
  }

  async function exportWorkspaceBackup(selection: BackupSelection, signal: AbortSignal) {
    const repository = draftRepository;
    if (selection.drafts.length && !repository) throw new Error("초안 저장소를 열지 못했습니다.");
    if (
      selection.drafts.some(({ id }) => id === activeDraftId) &&
      !(await draftPersistence.flush())
    )
      throw new Error(
        "현재 글을 저장하지 못했습니다. 충돌을 해결하거나 이 글을 단일 초안 파일로 저장해 주세요.",
      );
    const drafts = selection.drafts.length
      ? await repository!.readBackupDrafts(selection.drafts)
      : [];
    signal.throwIfAborted();
    const storage = draftStorage();
    const availablePresets =
      selection.presetIds.length && storage ? readPresetSnapshotsForUpdate(storage, true) : [];
    const selected = new Set(selection.presetIds);
    const chosenPresets = availablePresets?.filter(({ id }) => selected.has(id));
    if (!chosenPresets || chosenPresets.length !== selected.size)
      throw new Error("선택한 프리셋이 바뀌었거나 읽을 수 없습니다. 목록을 다시 확인해 주세요.");
    const backup = createWorkspaceBackup({ drafts, presets: chosenPresets });
    downloadTextFile(backup.filename, backup.content, "application/json");
  }

  async function reviewWorkspaceBackup(file: File, signal: AbortSignal) {
    const current = editor;
    if (!current || current.isDestroyed) throw new Error("편집기를 연 뒤 다시 시도해 주세요.");
    const contents = await readWorkspaceBackup(file, current.schema);
    signal.throwIfAborted();
    const repository = draftRepository;
    if (contents.drafts.length && !repository)
      throw new Error("새 초안을 저장할 브라우저 저장소를 열지 못했습니다.");
    const draftDuplicates = contents.drafts.length
      ? (await repository!.inspectBackup(contents.drafts)).duplicates
      : [];
    signal.throwIfAborted();
    const storage = draftStorage();
    const existing = storage && readPresetSnapshotsForUpdate(storage, true);
    const presets = existing && planPresetRestore(contents.presets, existing);
    return {
      contents,
      draftDuplicates,
      presetDuplicates: presets ? presets.existingDuplicates : [],
      presetCapacity: presets ? presets.remaining : undefined,
    };
  }

  function preparePresetBackupRestore(selected: BackupContents["presets"]) {
    const storage = draftStorage();
    const existing = storage && readPresetSnapshotsForUpdate(storage, true);
    if (!storage || !existing) throw new Error("프리셋 저장소를 읽지 못했습니다.");
    const plan = planPresetRestore(selected, existing);
    if (plan.additions.length > plan.remaining)
      throw new Error(
        `프리셋을 ${plan.remaining}개 더 저장할 수 있습니다. 복원할 프리셋을 줄여 주세요.`,
      );
    return { ...plan, storage, existing };
  }

  async function restoreWorkspaceBackup(contents: BackupContents) {
    const repository = draftRepository;
    if (contents.drafts.length && !repository)
      throw new Error("새 초안을 저장할 브라우저 저장소를 열지 못했습니다.");
    if (contents.presets.length) preparePresetBackupRestore(contents.presets);
    const drafts = contents.drafts.length
      ? await repository!.restoreBackup(contents.drafts)
      : { added: [], duplicates: [] };
    if (drafts.added.length) {
      announceDraftChange(drafts.added[0].id, "draft");
      void refreshDraftList();
    }
    let presetCount = 0;
    let presetDuplicates = 0;
    let presetError = "";
    if (contents.presets.length) {
      try {
        // The draft transaction can yield to another tab. Re-plan against the latest presets.
        const plan = preparePresetBackupRestore(contents.presets);
        if (
          plan.additions.length &&
          !writePresetSnapshots(plan.storage, [...plan.additions, ...plan.existing])
        )
          throw new Error(
            "프리셋을 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.",
          );
        presetCount = plan.additions.length;
        presetDuplicates = plan.duplicates.length;
        presetController.refresh();
      } catch (error) {
        presetError = error instanceof Error ? error.message : "프리셋을 저장하지 못했습니다.";
      }
    }
    return {
      drafts: drafts.added.length,
      presets: presetCount,
      duplicates: drafts.duplicates.length + presetDuplicates,
      presetError,
    };
  }

  async function importDraftFile(file: File, signal?: AbortSignal) {
    const currentEditor = editor;
    if (!currentEditor || currentEditor.isDestroyed)
      return { error: true, message: "편집기를 연 뒤 다시 시도해 주세요." };
    const cancelled = { error: false, message: "불러오기를 취소했습니다." };
    const isCancelled = () =>
      signal?.aborted || currentEditor.isDestroyed || editor !== currentEditor;
    if (isCancelled()) return cancelled;
    const fingerprint = currentDraftHistoryFingerprint();
    try {
      const snapshot = await readDraftFile(file, currentEditor.schema);
      if (isCancelled()) return cancelled;
      if (fingerprint !== currentDraftHistoryFingerprint()) {
        return { error: true, message: "파일을 읽는 동안 글이 바뀌었습니다. 다시 불러와 주세요." };
      }
      if (
        !window.confirm(
          "현재 글을 초안 파일의 내용으로 바꿀까요? 이전 글은 초안 기록에 보관합니다.",
        )
      ) {
        return { error: false, message: "불러오기를 취소했습니다." };
      }
      if (!(await checkpointCurrentDraftBeforeReplacement())) {
        return {
          error: true,
          message: "현재 글을 초안 기록에 보관하지 못했습니다. 먼저 파일로 저장해 주세요.",
        };
      }
      if (isCancelled()) return cancelled;
      replaceEditorDocument(snapshot.document, snapshot.preferences);
      markdownDraft = snapshot.markdownDraft ?? "";
      aiCandidate = snapshot.aiCandidate ?? "";
      resetMarkdownImportState();
      cancelLlmGeneration();
      isLinkPanelOpen = false;
      linkDraft = "";
      linkError = false;
      draftHistoryController.markBaseline();
      return { error: false, message: "파일의 글과 서식을 불러왔습니다." };
    } catch (error) {
      if (isCancelled()) return cancelled;
      return {
        error: true,
        message: error instanceof Error ? error.message : "초안 파일을 읽지 못했습니다.",
      };
    }
  }

  function downloadInvalidDraft() {
    if (!invalidDraftRaw) {
      return;
    }

    const url = URL.createObjectURL(new Blob([invalidDraftRaw], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "dc-code-paste-invalid-draft.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    invalidDraftDownloaded = true;
  }

  async function resumeDraftSaving() {
    if (!invalidDraftRaw || (!invalidDraftBackupKey && !invalidDraftDownloaded)) return;
    try {
      await draftRepository?.dismissInvalidLegacy();
      invalidDraftRaw = "";
      invalidDraftBackupKey = "";
    } catch {
      storageLoadError = "손상된 초안의 복구 상태를 저장하지 못했습니다.";
    }
  }

  function currentDraftData() {
    return {
      document: documentJson,
      preferences: currentDraftPreferences(),
      markdownDraft,
      aiCandidate,
    };
  }

  type DraftSignal = { id: string; kind: "draft" | "history" | "copy" };
  type OpenDraftView = DraftView & { pending?: DraftView["snapshot"] };

  function exitStores() {
    const stores: Storage[] = [];
    const local = draftStorage();
    if (local) stores.push(local);
    try {
      stores.push(window.sessionStorage);
    } catch {
      /* Persistent storage may still be available. */
    }
    return stores;
  }

  async function recoverExitedDraft(
    repository: DraftRepository,
    view: DraftView,
    validate: (snapshot: DraftView["snapshot"]) => boolean,
  ): Promise<OpenDraftView> {
    let latest = view;
    let pending: DraftView["snapshot"] | undefined;
    for (const record of pendingDraftExits(view.entry.id, exitStores())) {
      const { snapshot, id, revision, recoveryId } = record.pending;
      if (!validate(snapshot)) continue;
      if (draftFingerprint(latest.snapshot) === draftFingerprint(snapshot)) {
        record.clear();
        continue;
      }
      try {
        const result = await repository.recover(id, revision, snapshot, recoveryId);
        latest = result.view;
        record.clear();
        pending = undefined;
        if (result.saved !== undefined) announceDraftChange(id, result.saved ? "draft" : "history");
      } catch {
        if (!latest.entry.archived && latest.entry.revision === revision) pending = snapshot;
        storageLoadError =
          "종료 직전 편집을 아직 저장하지 못했습니다. 복구본은 브라우저에 남아 있습니다.";
      }
    }
    return { ...latest, pending };
  }

  function announceDraftChange(id: string, kind: DraftSignal["kind"]) {
    const message: DraftSignal = { id, kind };
    try {
      if (draftChannel) draftChannel.postMessage(message);
      else
        draftStorage()?.setItem(
          draftWorkspaceSignalKey,
          JSON.stringify({ ...message, nonce: createSnapshotId() }),
        );
    } catch {
      // The database revision check still prevents overlapping saves.
    }
  }

  async function refreshDraftList() {
    if (!isStoragePanelOpen) return;
    const turn = ++listTurn;
    try {
      const entries = await draftRepository?.list();
      if (entries && turn === listTurn && isStoragePanelOpen) draftList = entries;
    } catch {
      // Retain the last list if storage becomes unavailable.
    }
  }

  async function receiveDraftChange({ id, kind }: DraftSignal) {
    if (kind === "draft") {
      void refreshDraftList();
      if (id === activeDraftId && canPersistDraft) await draftPersistence.observeExternal(id);
      if (id === activeDraftId && draftSaveState === "conflict")
        void draftHistoryController.refresh(id);
    }
    if (id !== activeDraftId) return;
    if (kind === "history") void draftHistoryController.refresh(id);
    if (kind !== "copy") return;
    const turn = ++copyTurn;
    try {
      const output = await draftRepository?.getCopy(id);
      if (id !== activeDraftId || turn !== copyTurn) return;
      lastCopiedOutput = output;
      copiedOutputPersisted = true;
      copiedOutputError = "";
      savedOutputCopyState = "idle";
    } catch {
      // Keep the last visible copy on a failed read.
    }
  }

  function installDraft(view: OpenDraftView, current: Editor) {
    const source = view.pending ?? view.snapshot;
    const next = current.schema.nodeFromJSON(source.document);
    next.check();
    current.view.updateState(EditorState.create({ doc: next, plugins: current.state.plugins }));
    editorTransferTooLarge = false;
    activeDraftId = view.entry.id;
    applyDraftPreferences(source.preferences);
    markdownDraft = source.markdownDraft ?? "";
    aiCandidate = source.aiCandidate ?? "";
    aiCandidateError = "";
    invalidDraftRaw = view.invalidLegacy ?? "";
    invalidDraftBackupKey = view.invalidLegacy ? "indexeddb" : "";
    invalidDraftDownloaded = false;
    resetMarkdownImportState();
    cancelLlmGeneration();
    activeToolPanel = null;
    isLinkPanelOpen = false;
    isCopiedOutputOpen = false;
    failedCopyOutput = undefined;
    copyTurn += 1;
    lastCopiedOutput = view.copiedOutput;
    copiedOutputPersisted = true;
    copiedOutputError = "";
    savedOutputCopyState = "idle";
    draftHistoryController.initialize(view.history);
    draftPersistence.accept(view);
    refreshEditorState(current);
    documentReplacementVersion += 1;
  }

  async function changeOpenDraft(
    action: (repository: DraftRepository, id: string) => Promise<DraftView | undefined>,
    preserveConflict = false,
  ) {
    const repository = draftRepository;
    const current = editor;
    const id = activeDraftId;
    if (!repository || !current || !id || draftSwitching) return false;
    draftSwitching = true;
    cancelLlmGeneration();
    storageLoadError = "";
    current.setEditable(false, false);
    const fingerprint = currentDraftHistoryFingerprint();
    try {
      const saved = await draftPersistence.flush();
      if ((!saved && !preserveConflict) || currentDraftHistoryFingerprint() !== fingerprint) {
        storageLoadError = "현재 글을 저장하지 못했습니다. 글을 저장한 뒤 다시 시도해 주세요.";
        return false;
      }
      const selected = await action(repository, id);
      if (!selected || current.isDestroyed || activeDraftId !== id) return false;
      const view = await recoverExitedDraft(repository, selected, (snapshot) =>
        validateStoredDocument(snapshot.document),
      );
      if (current.isDestroyed || activeDraftId !== id) return false;
      if (currentDraftHistoryFingerprint() !== fingerprint) {
        await repository.select(id);
        storageLoadError = "전환 중 편집 내용이 바뀌었습니다. 글을 저장한 뒤 다시 시도해 주세요.";
        return false;
      }
      installDraft(view, current);
      return true;
    } catch {
      storageLoadError = "저장함을 변경하지 못했습니다. 열려 있는 글은 그대로 유지됩니다.";
      return false;
    } finally {
      if (!current.isDestroyed) current.setEditable(true, false);
      draftSwitching = false;
      void refreshDraftList();
    }
  }

  async function openDraft(id: string) {
    if (id === activeDraftId) return;
    await changeOpenDraft(async (repository) => {
      const view = await repository.select(id);
      if (!view) throw new Error("Draft is unavailable.");
      return view;
    });
  }

  async function createNewDraft() {
    return changeOpenDraft(async (repository) => {
      const view = await repository.create(createEmptyDraftSnapshot());
      announceDraftChange(view.entry.id, "draft");
      return view;
    });
  }

  function createEmptyDraftSnapshot() {
    const empty = editor?.schema.nodeFromJSON(emptyDocument).toJSON() ?? emptyDocument;
    return createDraftSnapshot(empty, defaultDraftPreferences());
  }

  async function setDraftArchived(entry: DraftListItem, archived: boolean) {
    const repository = draftRepository;
    if (!repository || !activeDraftId || draftSwitching) return;
    const fallback = createEmptyDraftSnapshot();
    if (entry.id === activeDraftId && archived) {
      await changeOpenDraft(async (repo, id) => {
        const view = await repo.archive(
          id,
          true,
          id,
          draftPersistence.revision,
          fallback,
          validateStoredDocument,
        );
        announceDraftChange(id, "draft");
        return view;
      });
      return;
    }
    try {
      await repository.archive(
        entry.id,
        archived,
        activeDraftId,
        entry.revision,
        fallback,
        validateStoredDocument,
      );
      announceDraftChange(entry.id, "draft");
    } catch {
      storageLoadError = "글의 보관 상태를 바꾸지 못했습니다. 목록을 다시 확인해 주세요.";
    } finally {
      void refreshDraftList();
    }
  }

  function defaultDraftPreferences(): DraftPreferences {
    return {
      ...defaultWritingPreferences,
      bodyFontFamily: rememberedWritingAppearance?.bodyFontFamily ?? defaultProseFontFamily,
      bodyFontSize: rememberedWritingAppearance?.bodyFontSize ?? defaultBodyFontSize,
      selectionFontFamily: rememberedWritingAppearance?.bodyFontFamily ?? defaultProseFontFamily,
      selectionFontSize: rememberedWritingAppearance?.bodyFontSize ?? defaultBodyFontSize,
      documentTheme:
        rememberedWritingAppearance?.documentTheme ?? defaultWritingPreferences.documentTheme,
      readingLayout:
        rememberedWritingAppearance?.readingLayout ?? defaultWritingPreferences.readingLayout,
    };
  }

  function currentDraftPreferences(): DraftPreferences {
    return {
      language,
      theme,
      bodyFontFamily,
      bodyFontSize,
      selectionFontFamily,
      selectionFontSize,
      codeFontSize,
      showLineNumbers,
      documentTheme,
      readingLayout,
      structure: defaultDcExportStructure,
    };
  }

  function cloneSerializableValue<T>(value: T): T {
    return JSON.parse(JSON.stringify($state.snapshot(value))) as T;
  }

  function currentWritingAppearance(): WritingAppearance {
    return { bodyFontFamily, bodyFontSize, documentTheme, readingLayout };
  }

  function rememberCurrentWritingAppearance() {
    const saved = writeWritingDefaults(draftStorage(), currentWritingAppearance());
    if (!saved) {
      writingDefaultsStatus = "error";
      return;
    }
    rememberedWritingAppearance = saved;
    writingDefaultsStatus = "saved";
  }

  function forgetWritingAppearance() {
    if (!clearWritingDefaults(draftStorage())) {
      writingDefaultsStatus = "error";
      return;
    }
    rememberedWritingAppearance = undefined;
    writingDefaultsStatus = "cleared";
  }

  function cloneDocumentContent(document: JSONContent): JSONContent {
    return cloneSerializableValue(document);
  }

  function cloneDraftPreferences(preferences: DraftPreferences): DraftPreferences {
    return cloneSerializableValue(preferences);
  }

  function replaceEditorDocument(document: JSONContent, preferences = currentDraftPreferences()) {
    const nextDocument = cloneDocumentContent(document);
    if (editor) {
      if (
        !replaceDocumentWithPreferences(
          editor,
          nextDocument,
          cloneDraftPreferences(currentDraftPreferences()),
          cloneDraftPreferences(preferences),
        )
      )
        return false;
      refreshEditorState(editor);
      documentReplacementVersion += 1;
    } else {
      documentSnapshot = snapshotJson(nextDocument);
      applyDraftPreferences(preferences);
    }
    return true;
  }

  function isKnownBodySize(value: string) {
    return bodySizes.includes(value);
  }

  function isKnownCodeSize(value: string) {
    return codeSizes.includes(value);
  }

  function applyDraftPreferences(preferences: DraftPreferences) {
    bodyFontFamily = preferences.bodyFontFamily;
    selectionFontFamily = preferences.selectionFontFamily;
    language = preferences.language;
    theme = preferences.theme;
    bodyFontSize = isKnownBodySize(preferences.bodyFontSize)
      ? preferences.bodyFontSize
      : defaultBodyFontSize;
    selectionFontSize = isKnownBodySize(preferences.selectionFontSize)
      ? preferences.selectionFontSize
      : defaultBodyFontSize;
    codeFontSize = isKnownCodeSize(preferences.codeFontSize)
      ? preferences.codeFontSize
      : defaultCodeFontSize;
    showLineNumbers = preferences.showLineNumbers;
    documentTheme = preferences.documentTheme;
    readingLayout = normalizeReadingLayout(preferences.readingLayout);
  }

  function changeDocumentPreferences(
    changes: Partial<
      Pick<
        DraftPreferences,
        | "bodyFontFamily"
        | "bodyFontSize"
        | "documentTheme"
        | "readingLayout"
        | "theme"
        | "codeFontSize"
        | "showLineNumbers"
      >
    >,
  ) {
    const before = cloneDraftPreferences(currentDraftPreferences());
    const after = { ...before, ...changes };
    if (editor) recordDocumentPreferencesChange(editor, before, after);
    else applyDraftPreferences(after);
  }

  function firstCodeBlockLanguage(value: JSONContent): DcLanguageId | undefined {
    if (
      value.type === "codeBlock" &&
      typeof value.attrs?.language === "string" &&
      isSupportedLanguage(value.attrs.language)
    ) {
      return value.attrs.language;
    }

    for (const child of value.content ?? []) {
      const found = firstCodeBlockLanguage(child);
      if (found) {
        return found;
      }
    }

    return undefined;
  }

  function presetDateLabel(value: string) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    return new Intl.DateTimeFormat("ko-KR", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }

  function countDocumentText(value: JSONContent): number {
    const ownTextLength = typeof value.text === "string" ? value.text.length : 0;
    const childTextLength =
      value.content?.reduce((total, child) => total + countDocumentText(child), 0) ?? 0;

    return ownTextLength + childTextLength;
  }

  function languageLabel(value: DcLanguageId) {
    return supportedLanguages.find((item) => item.id === value)?.label ?? value;
  }

  function currentDraftHistoryFingerprint() {
    return draftHistoryController.currentFingerprint();
  }

  async function checkpointCurrentDraftBeforeReplacement() {
    if (draftSwitching) return false;
    const id = activeDraftId;
    const fingerprint = currentDraftHistoryFingerprint();
    return (
      (await draftHistoryController.checkpointBeforeReplacement()) &&
      !draftSwitching &&
      activeDraftId === id &&
      currentDraftHistoryFingerprint() === fingerprint
    );
  }

  function draftHistorySummary(snapshot: DraftHistorySnapshot) {
    const themeLabel =
      documentThemes.find((item) => item.value === snapshot.preferences.documentTheme)?.label ??
      "밝은 글";
    const textLength = countDocumentText(snapshot.document).toLocaleString();

    return `${themeLabel} · ${languageLabel(snapshot.preferences.language)} · ${textLength}자`;
  }

  function defaultDraftHistoryName(snapshot: DraftHistorySnapshot) {
    return `초안 ${presetDateLabel(snapshot.updatedAt)}`;
  }

  function draftHistoryName(snapshot: DraftHistorySnapshot) {
    return snapshot.name ?? defaultDraftHistoryName(snapshot);
  }

  function isRenaming(kind: RenameTarget["kind"], id: string) {
    return renameTarget?.kind === kind && renameTarget.id === id;
  }

  function clearScheduledPreviewRender() {
    previewRenderer.clearScheduledPreviewRender();
  }

  function clearScheduledDraftPersist() {
    draftPersistence.clearScheduled();
  }

  function isLineRangeInputInvalid(value: string) {
    const trimmed = value.trim();

    if (!trimmed) {
      return false;
    }

    return trimmed.split(",").some((part) => {
      const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);

      if (!match) {
        return true;
      }

      const start = Number.parseInt(match[1] ?? "", 10);
      const end = match[2] ? Number.parseInt(match[2], 10) : start;

      return (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 1 ||
        end < 1 ||
        start > maxHighlightLineNumber ||
        end > maxHighlightLineNumber
      );
    });
  }

  function closeTransientPanels() {
    cancelLlmGeneration();
    llmModels.cancel();
    closeCodeLineContextMenu();
    cancelRename();
    isLinkPanelOpen = false;
    isMarkdownPanelOpen = false;
    isLlmPanelOpen = false;
    isStoragePanelOpen = false;
    activeToolPanel = null;
    resetMarkdownImportState();
  }

  function resetMarkdownImportState() {
    markdownReview = undefined;
    markdownImportError = "";
  }

  function toggleMarkdownPanel() {
    isMarkdownPanelOpen = !isMarkdownPanelOpen;
    resetMarkdownImportState();

    if (isMarkdownPanelOpen) {
      cancelLlmGeneration();
      llmModels.cancel();
      isLlmPanelOpen = false;
      isStoragePanelOpen = false;
    }
  }

  function toggleStoragePanel() {
    isStoragePanelOpen = !isStoragePanelOpen;

    if (isStoragePanelOpen) {
      storageLoadError = "";
      cancelLlmGeneration();
      llmModels.cancel();
      isMarkdownPanelOpen = false;
      isLlmPanelOpen = false;
      resetMarkdownImportState();
    }
  }

  function toggleLlmPanel() {
    isLlmPanelOpen = !isLlmPanelOpen;
    llmRequest.clearError();

    if (isLlmPanelOpen) {
      isMarkdownPanelOpen = false;
      isStoragePanelOpen = false;
      resetMarkdownImportState();
      void llmModels.refresh(false);
    } else {
      cancelLlmGeneration();
      llmModels.cancel();
    }
  }

  function closeLlmPanel() {
    cancelLlmGeneration();
    llmModels.cancel();
    isLlmPanelOpen = false;
  }

  function cancelLlmGeneration() {
    llmRequest.cancel();
  }

  function markLlmInputChanged() {
    llmRequest.markInputChanged();
  }

  function setLlmModelAuthor(value: string) {
    llmModelAuthor = value;
    llmModels.openAutocomplete();
  }

  function updateLlmModel(value: string) {
    llmModel = value;
    markLlmInputChanged();
    llmModels.openAutocomplete();
  }

  function selectLlmModel(value: string) {
    llmModel = value;
    markLlmInputChanged();
    llmModels.closeAutocomplete();
  }

  function openLlmModelAutocomplete() {
    llmModels.openAutocomplete();
    if (!llmApiKey.trim() && openRouterModelState === "loaded") void llmModels.refresh(false);
  }

  function closeLlmModelAutocompleteSoon() {
    llmModels.closeAutocompleteSoon();
  }

  function closeLlmModelAutocomplete() {
    llmModels.closeAutocomplete();
  }

  function refreshOpenRouterModels() {
    return llmModels.refresh();
  }

  function setOpenRouterTopWeeklyOnly(value: boolean) {
    isOpenRouterTopWeeklyOnly = value;
    void llmModels.refresh(false);
  }

  function beginPresetRename(preset: PresetSnapshot, event: MouseEvent) {
    event.preventDefault();
    renameTarget = { kind: "preset", id: preset.id };
    renameDraft = preset.name;
  }

  function beginDraftHistoryRename(snapshot: DraftHistorySnapshot, event: MouseEvent) {
    event.preventDefault();
    renameTarget = { kind: "draft", id: snapshot.id };
    renameDraft = draftHistoryName(snapshot);
  }

  function cancelRename() {
    renameTarget = null;
    renameDraft = "";
  }

  function refreshPresetSnapshots() {
    presetController.refresh();
  }

  function clearPresetState() {
    presetController.clearState();
  }

  function refreshDraftHistorySnapshots() {
    draftHistoryController.refresh();
  }

  function setDraftHistorySavedState() {
    draftHistoryController.setSavedState();
  }

  function saveDraftHistorySnapshot(options: { automatic: boolean }) {
    return draftHistoryController.save(options);
  }

  function maybeSaveAutomaticDraftHistory() {
    draftHistoryController.maybeSaveAutomatic();
  }

  async function restoreDraftHistorySnapshot(snapshot: DraftHistorySnapshot) {
    if (!validateStoredDocument(snapshot.document)) return;
    if (!(await checkpointCurrentDraftBeforeReplacement())) {
      storageLoadError = "현재 글을 초안 기록에 보관하지 못했습니다. 현재 글은 그대로 유지됩니다.";
      return;
    }
    replaceEditorDocument(snapshot.document, snapshot.preferences);
    markdownDraft = snapshot.markdownDraft ?? "";
    aiCandidate = snapshot.aiCandidate ?? "";
    resetMarkdownImportState();
    cancelLlmGeneration();
    draftHistoryController.markBaseline();
  }

  async function saveDraftHistoryRename(id: string) {
    if (!isRenaming("draft", id)) return;
    if (await draftHistoryController.rename(id, renameDraft)) cancelRename();
  }

  async function deleteDraftHistory(id: string) {
    if (!(await draftHistoryController.remove(id))) return;
    if (isRenaming("draft", id)) cancelRename();
  }

  function prepareMarkdownReview() {
    const source = markdownDraft;
    resetMarkdownImportState();
    if (!source.trim()) {
      markdownImportError = "비어 있음";
      return;
    }
    if (!editor) {
      markdownImportError = "편집기를 연 뒤 다시 시도해 주세요.";
      return;
    }

    try {
      const result = reviewMarkdownImport(source, {
        defaultLanguage: language,
        sanitizeCodeHighlightLines: true,
      });
      markdownReview = { source, entries: result.entries };
      if (result.diagnostics.some(({ severity }) => severity === "error")) return;
      const validated = prepareMarkdownImportDocument(
        editor.schema,
        result.document,
        currentDraftPreferences(),
        source,
      );
      markdownReview = { ...markdownReview, document: editor.schema.nodeFromJSON(validated) };
    } catch (error) {
      markdownImportError =
        error instanceof Error ? error.message : "Markdown 문서를 읽을 수 없습니다.";
    }
  }

  async function reviewAiCandidate(target: "replace" | "new") {
    const candidate = aiCandidate;
    const draft = activeDraftId;
    if (!candidate || aiCandidateBusy || markdownApplying || draftSwitching) return;
    aiCandidateBusy = true;
    aiCandidateError = "";
    try {
      if (target === "new") {
        const opened = await changeOpenDraft(async (repository) => {
          const view = await repository.create({
            ...createEmptyDraftSnapshot(),
            markdownDraft: candidate,
          });
          announceDraftChange(view.entry.id, "draft");
          return view;
        });
        if (!opened) {
          aiCandidateError = storageLoadError || "새 초안을 열지 못했습니다.";
          return;
        }
      } else {
        const original = markdownDraft;
        if (original) {
          const checkpointed = await checkpointCurrentDraftBeforeReplacement();
          if (
            draft !== activeDraftId ||
            candidate !== aiCandidate ||
            !(isLlmPanelOpen || isMarkdownPanelOpen)
          )
            return;
          if (!checkpointed || original !== markdownDraft) {
            aiCandidateError = "기존 원고를 기록에 보관하지 못했습니다. 다시 시도해 주세요.";
            return;
          }
        }
        markdownDraft = candidate;
        aiCandidate = "";
      }
      cancelLlmGeneration();
      llmModels.cancel();
      isLlmPanelOpen = isStoragePanelOpen = false;
      isMarkdownPanelOpen = true;
      prepareMarkdownReview();
      await tick();
      document
        .querySelector<HTMLTextAreaElement>("#markdown-panel textarea")
        ?.focus({ preventScroll: true });
    } finally {
      aiCandidateBusy = false;
    }
  }

  function discardAiCandidate() {
    if (aiCandidateBusy || markdownApplying || draftSwitching) return;
    aiCandidate = aiCandidateError = "";
    cancelLlmGeneration();
  }

  async function applyMarkdownReview(mode: MarkdownApplyMode) {
    const current = editor;
    const review = markdownReview;
    const parsed = review?.document;
    if (
      !current ||
      !review ||
      !parsed ||
      review.source !== markdownDraft ||
      aiCandidateBusy ||
      markdownApplying ||
      draftSwitching
    )
      return false;
    const id = activeDraftId;
    const oldDocument = current.state.doc;
    markdownApplying = true;
    markdownImportError = "";
    try {
      const preferences = currentDraftPreferences();
      const content =
        mode === "append" ? oldDocument.copy(oldDocument.content.append(parsed.content)) : parsed;
      if (mode !== "append")
        preferences.language = firstCodeBlockLanguage(parsed.toJSON()) ?? preferences.language;
      const document = prepareMarkdownImportDocument(
        current.schema,
        content.toJSON(),
        preferences,
        review.source,
      );
      if (mode === "new") {
        const changed = await changeOpenDraft(async (repository) => {
          if (markdownReview !== review || activeDraftId !== id || !isMarkdownPanelOpen) return;
          const view = await repository.create(
            createDraftSnapshot(document, preferences, review.source),
          );
          announceDraftChange(view.entry.id, "draft");
          return view;
        });
        if (!changed) {
          if (markdownReview === review)
            markdownImportError = storageLoadError || "새 초안을 만들지 못했습니다.";
          return false;
        }
      } else {
        const checkpointed = await checkpointCurrentDraftBeforeReplacement();
        if (markdownReview !== review || activeDraftId !== id || !isMarkdownPanelOpen) return false;
        if (!checkpointed || current.state.doc !== oldDocument) {
          markdownImportError =
            "복구 지점을 저장하지 못했거나 글이 바뀌었습니다. 다시 시도해 주세요.";
          return false;
        }
        const applied =
          mode === "append"
            ? appendDocumentContent(current, parsed.content)
            : replaceEditorDocument(document, preferences);
        if (!applied) throw new Error("글을 적용하지 못했습니다. 다시 시도해 주세요.");
        if (mode === "append") refreshEditorState(current);
      }

      isLlmPanelOpen = false;
      isMarkdownPanelOpen = false;
      resetMarkdownImportState();
      return true;
    } catch (error) {
      if (markdownReview === review)
        markdownImportError =
          error instanceof Error ? error.message : "Markdown을 적용하지 못했습니다.";
      return false;
    } finally {
      markdownApplying = false;
    }
  }

  function clearMarkdownDraft() {
    markdownDraft = "";
    resetMarkdownImportState();
  }

  function saveCurrentPreset() {
    presetController.save();
  }

  async function applyPreset(preset: PresetSnapshot) {
    if (!validateStoredDocument(preset.document)) return;
    if (!(await presetController.apply(preset)))
      storageLoadError = "현재 글을 초안 기록에 보관하지 못했습니다. 현재 글은 그대로 유지됩니다.";
  }

  function validateStoredDocument(document: JSONContent) {
    storageLoadError = "";
    if (!editor) {
      storageLoadError = "편집기를 연 뒤 다시 시도해 주세요.";
      return false;
    }
    try {
      editor.schema.nodeFromJSON(document).check();
      return true;
    } catch {
      storageLoadError = "저장된 글의 문서 구조를 읽을 수 없습니다. 현재 글은 그대로 유지됩니다.";
      return false;
    }
  }

  function savePresetRename(id: string) {
    if (!isRenaming("preset", id)) {
      return;
    }

    if (presetController.rename(id, renameDraft)) cancelRename();
  }

  function deletePreset(id: string) {
    if (!presetController.remove(id)) return;
    if (isRenaming("preset", id)) {
      cancelRename();
    }
  }

  function exportOptions(): DcExportOptions {
    return {
      theme,
      bodyFontFamily,
      bodyFontSize,
      codeFontSize,
      showLineNumbers,
      documentTheme,
      readingLayout,
      structure: defaultDcExportStructure,
    };
  }

  function capturePublication(): PublicationSnapshot {
    return {
      document: documentSnapshot,
      draftId: activeDraftId,
      options: exportOptions(),
      preferences: untrack(currentDraftPreferences),
    };
  }

  function captureSelectedBlocks() {
    if (!editor || editorMountState !== "ready") return;
    const { doc, selection } = editor.state;
    const range = selectedTopLevelBlockRange(selection);
    if (!range) return;
    const single = selection.empty ? selectedBlockTarget(editor)?.node : undefined;
    const content = single
      ? [readDocument(single).toJSON()]
      : Array.from({ length: range.end - range.start }, (_, index) =>
          readDocument(doc.child(range.start + index)).toJSON(),
        );
    const snapshot = snapshotJson({ type: "doc", content });
    if (snapshot.isEmpty) return;
    return { snapshot, options: exportOptions(), blockCount: content.length };
  }

  function matchesCurrentPublication(snapshot: PublicationSnapshot) {
    return (
      snapshot.draftId === activeDraftId &&
      snapshot.document === documentSnapshot &&
      JSON.stringify(snapshot.options) === JSON.stringify(exportOptions())
    );
  }

  const canCopySource = $derived(
    Boolean(
      !activeCopyChannel &&
      !isRendering &&
      !previewError &&
      previewOutput?.article.bytes &&
      matchesCurrentPublication(previewOutput.snapshot),
    ),
  );

  async function retryPreview() {
    await previewRenderer.renderPreview(capturePublication());
  }

  function retryEditor() {
    void retryEditorMount?.();
  }

  function setPreviewVisible(value: boolean) {
    if (previewVisible === value) return;
    previewJustOpened = value;
    previewVisible = value;
    startFirstPreviewMeasure();
  }

  function startFirstPreviewMeasure() {
    if (firstPreviewMeasured) return;
    firstPreviewStarted =
      previewVisible && previewMode === "rendered" ? performance.now() : undefined;
  }

  function finishFirstPreviewMeasure() {
    if (firstPreviewStarted === undefined || !previewArticle?.bytes || !canCopySource) return;
    performance.measure("dc-code-paste:first-preview", { start: firstPreviewStarted });
    firstPreviewStarted = undefined;
    firstPreviewMeasured = true;
  }

  function scheduleDraftPersist() {
    const document = documentSnapshot;
    const preferences = currentDraftPreferences();
    // The Markdown draft changes even while its panel is closed.
    const markdown = markdownDraft;
    const candidate = aiCandidate;
    draftPersistence.schedule(() => ({
      document: document.toJSON(),
      preferences,
      markdownDraft: markdown,
      aiCandidate: candidate,
    }));
  }

  function flushScheduledDraftPersist() {
    return draftPersistence.flush();
  }

  async function saveBeforeAppUpdate() {
    if (
      !editor ||
      !activeDraftId ||
      !canPersistDraft ||
      draftSwitching ||
      markdownApplying ||
      aiCandidateBusy
    )
      return false;
    const draftId = activeDraftId;
    const fingerprint = draftFingerprint(currentDraftData());
    return (
      (await flushScheduledDraftPersist()) &&
      draftId === activeDraftId &&
      draftSaveState === "saved" &&
      fingerprint === draftFingerprint(currentDraftData())
    );
  }

  async function retryDraftSave() {
    if (activeDraftId) {
      await draftPersistence.flush();
      return;
    }
    const current = editor;
    if (!current || draftSwitching) return;
    draftSwitching = true;
    try {
      const repository = createDraftRepository(window.indexedDB, draftStorage());
      draftRepository?.close();
      draftRepository = repository;
      const data = currentDraftData();
      const saved = createDraftSnapshot(
        data.document,
        data.preferences,
        data.markdownDraft,
        data.aiCandidate,
      );
      const stored = await repository.initialize(saved, (snapshot) => {
        try {
          current.schema.nodeFromJSON(snapshot.document).check();
          return true;
        } catch {
          return false;
        }
      });
      if (current.isDestroyed || draftRepository !== repository) return;
      const latest = currentDraftData();
      const latestSnapshot = createDraftSnapshot(
        latest.document,
        latest.preferences,
        latest.markdownDraft,
        latest.aiCandidate,
      );
      const newDraft = draftFingerprint(latest) !== draftFingerprint(stored.snapshot);
      const view = newDraft ? await repository.create(latestSnapshot) : stored;
      if (current.isDestroyed || draftRepository !== repository) return;
      if (newDraft) announceDraftChange(view.entry.id, "draft");
      const copy = lastCopiedOutput;
      let unpersistedCopy: CopiedOutput | undefined;
      if (copy && !view.copiedOutput) {
        try {
          await repository.writeCopy(view.entry.id, copy);
          view.copiedOutput = copy;
        } catch {
          unpersistedCopy = lastCopiedOutput;
        }
      }
      if (current.isDestroyed || draftRepository !== repository) return;
      const stillEditing = draftFingerprint(currentDraftData()) !== draftFingerprint(latest);
      if (stillEditing) {
        activeDraftId = view.entry.id;
        draftPersistence.accept(view);
        draftHistoryController.initialize(view.history);
      } else {
        installDraft(view, current);
      }
      if (unpersistedCopy) {
        lastCopiedOutput = unpersistedCopy;
        copiedOutputPersisted = false;
      }
      canPersistDraft = true;
      storageLoadError = "";
      void refreshDraftList();
    } catch {
      storageLoadError =
        "브라우저 초안 저장소를 열지 못했습니다. 초안 파일로 글을 보관할 수 있습니다.";
    } finally {
      draftSwitching = false;
    }
  }

  const conflictChangedMessage =
    "비교한 뒤 글이나 저장 리비전이 바뀌었습니다. 최신본을 다시 비교해 주세요.";

  function isCurrentConflict(review: DraftConflictToken) {
    return (
      activeDraftId === review.id &&
      draftSaveState === "conflict" &&
      draftFingerprint(currentDraftData()) === review.localFingerprint
    );
  }

  async function readDraftConflictReview(): Promise<DraftConflictReview> {
    const id = activeDraftId;
    if (!id || !draftRepository || draftSaveState !== "conflict" || draftSwitching)
      throw new Error("현재 비교할 저장 충돌이 없습니다.");
    const local = currentDraftData();
    const localFingerprint = draftFingerprint(local);
    const remote = await draftRepository.read(id);
    if (!remote) throw new Error("다른 탭의 글을 읽을 수 없습니다.");
    const token = { id, revision: remote.entry.revision, localFingerprint };
    if (!isCurrentConflict(token)) throw new Error(conflictChangedMessage);
    const other = validateStoredDocument(remote.snapshot.document) ? remote.snapshot : undefined;
    return { token, local, other, archived: remote.entry.archived };
  }

  async function resolveDraftConflict(action: DraftConflictAction, review: DraftConflictToken) {
    const repository = draftRepository;
    if (!repository || !editor || draftSwitching || !isCurrentConflict(review))
      return conflictChangedMessage;
    try {
      const latest = await repository.read(review.id);
      if (!latest || latest.entry.revision !== review.revision || !isCurrentConflict(review))
        return conflictChangedMessage;
      if (latest.entry.archived && action !== "split")
        return "다른 탭에서 이 글을 보관했습니다. 내 글을 새 초안으로 저장할 수 있습니다.";
      if (action !== "split" && !validateStoredDocument(latest.snapshot.document))
        return "다른 탭의 글을 열 수 없습니다. 내 글을 새 초안으로 저장할 수 있습니다.";

      if (action === "overwrite") {
        return (await draftPersistence.overwrite(review))
          ? ""
          : "다른 탭의 글을 덮어쓰지 못했습니다. 최신본을 다시 비교해 주세요.";
      }
      if (action === "split") {
        const opened = await changeOpenDraft(async (target) => {
          if (!isCurrentConflict(review)) return;
          const { document, preferences, markdownDraft, aiCandidate } = currentDraftData();
          const view = await target.create(
            createDraftSnapshot(document, preferences, markdownDraft, aiCandidate),
            review,
          );
          announceDraftChange(view.entry.id, "draft");
          return view;
        }, true);
        return opened ? "" : "새 초안을 열지 못했습니다. 최신본을 다시 비교해 주세요.";
      }

      if (!(await checkpointCurrentDraftBeforeReplacement()))
        return "내 글을 초안 기록에 보관하지 못했습니다.";
      const remote = await repository.read(review.id);
      if (
        !remote ||
        remote.entry.archived ||
        remote.entry.revision !== review.revision ||
        draftSwitching ||
        !isCurrentConflict(review)
      )
        return conflictChangedMessage;
      if (!validateStoredDocument(remote.snapshot.document))
        return "다른 탭의 글을 열 수 없습니다.";
      draftPersistence.accept(remote);
      replaceEditorDocument(remote.snapshot.document, remote.snapshot.preferences);
      markdownDraft = remote.snapshot.markdownDraft ?? "";
      aiCandidate = remote.snapshot.aiCandidate ?? "";
      resetMarkdownImportState();
      cancelLlmGeneration();
      return "";
    } catch {
      return "충돌 조치를 완료하지 못했습니다. 최신본을 다시 비교해 주세요.";
    }
  }

  function normalizeBlockLabel(value: unknown) {
    return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 40) : "";
  }

  function normalizeEditableBlockValue(
    value: unknown,
    target: Pick<EditableBlockLabelTarget, "attrName" | "fallback">,
  ) {
    return target.attrName === "number"
      ? normalizeTutorialStepNumber(value, Number(target.fallback))
      : normalizeBlockLabel(value);
  }

  function editableBlockLabelFallback(nodeName: string, attrs: Record<string, unknown> = {}) {
    if (nodeName === "heroBlock") {
      return { attrName: "label" as const, fallback: defaultHeroBlockLabel };
    }

    if (nodeName === "summaryBox") {
      return { attrName: "label" as const, fallback: defaultSummaryBoxLabel };
    }

    if (nodeName === "tutorialStep") {
      return { attrName: "number" as const, fallback: "1" };
    }

    if (nodeName === "comparisonColumn") {
      return {
        attrName: "title" as const,
        fallback: attrs.side === "right" ? "After" : "Before",
      };
    }

    const calloutKind = calloutKindFromNodeName(nodeName);
    return calloutKind
      ? { attrName: "label" as const, fallback: defaultCalloutLabel(calloutKind) }
      : undefined;
  }

  function findEditableBlockLabelTargetFromResolvedPos(
    resolvedPos: ResolvedPos,
  ): (EditableBlockLabelTarget & { label: string }) | null {
    for (let depth = resolvedPos.depth; depth > 0; depth -= 1) {
      const node = resolvedPos.node(depth);
      const config = editableBlockLabelFallback(node.type.name, node.attrs);

      if (!config) {
        continue;
      }

      const fallback =
        node.type.name === "tutorialStep" && depth > 0
          ? String(resolvedPos.index(depth - 1) + 1)
          : config.fallback;
      const value =
        normalizeEditableBlockValue(node.attrs[config.attrName], {
          attrName: config.attrName,
          fallback,
        }) || normalizeEditableBlockValue(fallback, config);

      return {
        type: node.type.name,
        pos: resolvedPos.before(depth),
        fallback,
        attrName: config.attrName,
        label: value,
      };
    }

    return null;
  }

  function syncBlockLabelTarget(
    target: (EditableBlockLabelTarget & { label: string }) | null,
    force = false,
  ) {
    const fingerprint = JSON.stringify(target);
    if (!force && fingerprint === blockLabelFingerprint) return;
    blockLabelFingerprint = fingerprint;
    if (!target) {
      blockLabelTarget = null;
      blockLabelDraft = "";
      return;
    }

    blockLabelTarget = {
      type: target.type,
      pos: target.pos,
      fallback: target.fallback,
      attrName: target.attrName,
    };
    blockLabelDraft = target.label;
  }

  function findEditableBlockLabelTarget(current: Editor) {
    return findEditableBlockLabelTargetFromResolvedPos(current.state.selection.$from);
  }

  function syncBlockLabelDraft(current: Editor, force = false) {
    syncBlockLabelTarget(findEditableBlockLabelTarget(current), force);
  }

  function syncBlockLabelDraftFromPosition(current: Editor, pos: number) {
    syncBlockLabelTarget(
      findEditableBlockLabelTargetFromResolvedPos(current.state.doc.resolve(pos)),
      true,
    );
  }

  function syncTutorialBlockTarget(current: Editor) {
    tutorialBlockTarget = findTutorialBlockTargetFromResolvedPos(current.state.selection.$from);
  }

  function syncTutorialBlockTargetFromPosition(current: Editor, pos: number) {
    tutorialBlockTarget = findTutorialBlockTargetFromResolvedPos(current.state.doc.resolve(pos));
  }

  function selectedCalloutFromResolvedPos(resolvedPos: ResolvedPos) {
    for (let depth = resolvedPos.depth; depth > 0; depth -= 1) {
      const node = resolvedPos.node(depth);
      const kind = calloutKindFromNodeName(node.type.name);

      if (kind) {
        return {
          kind,
          color: normalizeCalloutToneColor(node.attrs.toneColor, kind),
        };
      }
    }

    return undefined;
  }

  function syncCalloutColorDraft(current: Editor) {
    const callout = selectedCalloutFromResolvedPos(current.state.selection.$from);

    if (callout) {
      activeCalloutKind = callout.kind;
      activeCalloutColor = callout.color;
    }
  }

  function syncCalloutColorDraftFromPosition(current: Editor, pos: number) {
    const callout = selectedCalloutFromResolvedPos(current.state.doc.resolve(pos));

    if (callout) {
      activeCalloutKind = callout.kind;
      activeCalloutColor = callout.color;
    }
  }

  function refreshEditorState(nextEditor: Editor) {
    const nextDocument = nextEditor.state.doc;
    if (nextDocument !== lastEditorDocument) {
      lastEditorDocument = nextDocument;
      documentSnapshot = readDocument(nextDocument);
    }
    syncBlockLabelDraft(nextEditor);
    syncTutorialBlockTarget(nextEditor);
    syncCalloutColorDraft(nextEditor);
    syncSelectionControls(nextEditor);
    editorSignal += 1;
  }

  function syncSelectionControls(current: Editor, force = false) {
    const attrs = current.getAttributes("codeBlock");
    const blockquoteAttrs = current.getAttributes("blockquote");
    const ctaGroupAttrs = current.getAttributes("ctaGroup");
    const textStyleAttrs = current.getAttributes("textStyle");
    const href = selectedLinkHref(current);
    const fingerprint = JSON.stringify({
      attrs,
      blockquoteAttrs,
      ctaGroupAttrs,
      textStyleAttrs,
      href,
    });
    // Preserve unfinished input when only the text or global appearance changed.
    if (!force && fingerprint === selectionControlsFingerprint) return;
    selectionControlsFingerprint = fingerprint;
    if (typeof attrs.language === "string" && isSupportedLanguage(attrs.language)) {
      language = attrs.language;
    }
    syncCodeLineMarkerDrafts(
      normalizeCodeLineMarkers({
        highlightLines: attrs.highlightLines,
        additionLines: attrs.additionLines,
        deletionLines: attrs.deletionLines,
      }),
    );
    codeFilename = normalizeCodeFilename(attrs.filename);
    quoteStyle = normalizeQuoteStyle(blockquoteAttrs.quoteStyle);
    ctaGroupLayout = normalizeCtaGroupLayout(ctaGroupAttrs.layout);
    linkDraft = href;
    linkError = false;
    if (typeof textStyleAttrs.fontSize === "string") selectionFontSize = textStyleAttrs.fontSize;
  }

  function isActive(name: string, attributes?: Record<string, unknown>) {
    void editorSignal;
    return editor?.isActive(name, attributes) ?? false;
  }

  function canUndo() {
    void editorSignal;
    return editor?.can().undo() ?? false;
  }

  function canRedo() {
    void editorSignal;
    return editor?.can().redo() ?? false;
  }

  function isCalloutActive() {
    void editorSignal;
    return editor ? calloutNodeNames.some((nodeName) => editor?.isActive(nodeName)) : false;
  }

  function runEditorCommand(command: (current: Editor) => boolean) {
    editorCommands.run(command);
  }

  function blockLabelPlaceholder() {
    void editorSignal;
    return blockLabelTarget?.fallback ?? "블록 선택";
  }

  function applyBlockLabel() {
    runEditorCommand((current) => {
      const selectionTarget = findEditableBlockLabelTarget(current);
      const target = blockLabelTarget ?? selectionTarget;

      if (!target) {
        return false;
      }

      const node = current.state.doc.nodeAt(target.pos);
      const fallback = node ? editableBlockLabelFallback(node.type.name, node.attrs) : undefined;

      if (!node || !fallback) {
        return false;
      }

      const label =
        normalizeEditableBlockValue(blockLabelDraft, target) ||
        normalizeEditableBlockValue(target.fallback, target);
      current.commands.focus();
      current.view.dispatch(
        current.state.tr
          .setNodeMarkup(target.pos, undefined, {
            ...node.attrs,
            [target.attrName]: label,
          })
          .scrollIntoView(),
      );
      blockLabelDraft = label;
      return true;
    });
  }

  function applyBlockLabelOnEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || isComposingKeyEvent(event)) {
      return;
    }

    event.preventDefault();
    applyBlockLabel();
  }

  function applyCodeBlock() {
    if (codeLineHighlightsInvalid || codeAdditionLinesInvalid || codeDeletionLinesInvalid) {
      return;
    }

    const { highlightLines, additionLines, deletionLines } = normalizeCodeLineMarkers({
      highlightLines: codeLineHighlights,
      additionLines: codeAdditionLines,
      deletionLines: codeDeletionLines,
    });
    const filename = normalizeCodeFilename(codeFilename);
    syncCodeLineMarkerDrafts({
      highlightLines,
      additionLines,
      deletionLines,
    });
    codeFilename = filename;

    editorCommands.applyCodeBlock({
      language,
      highlightLines,
      filename,
      additionLines,
      deletionLines,
    });
  }

  function applyCodeFilename(focusEditor = true) {
    const filename = normalizeCodeFilename(codeFilename);
    codeFilename = filename;
    editorCommands.updateCodeBlockAttributes({ filename }, focusEditor);
  }

  function applyCodeLineHighlights(focusEditor = true) {
    if (codeLineHighlightsInvalid) {
      return;
    }

    const markerAttrs = normalizeCodeLineMarkers(
      {
        highlightLines: codeLineHighlights,
        additionLines: codeAdditionLines,
        deletionLines: codeDeletionLines,
      },
      "highlightLines",
    );
    syncCodeLineMarkerDrafts(markerAttrs);
    editorCommands.updateCodeBlockAttributes(markerAttrs, focusEditor);
  }

  function applyCodeAdditionLines(focusEditor = true) {
    if (codeAdditionLinesInvalid) {
      return;
    }

    const markerAttrs = normalizeCodeLineMarkers(
      {
        highlightLines: codeLineHighlights,
        additionLines: codeAdditionLines,
        deletionLines: codeDeletionLines,
      },
      "additionLines",
    );
    syncCodeLineMarkerDrafts(markerAttrs);
    editorCommands.updateCodeBlockAttributes(markerAttrs, focusEditor);
  }

  function applyCodeDeletionLines(focusEditor = true) {
    if (codeDeletionLinesInvalid) {
      return;
    }

    const markerAttrs = normalizeCodeLineMarkers(
      {
        highlightLines: codeLineHighlights,
        additionLines: codeAdditionLines,
        deletionLines: codeDeletionLines,
      },
      "deletionLines",
    );
    syncCodeLineMarkerDrafts(markerAttrs);
    editorCommands.updateCodeBlockAttributes(markerAttrs, focusEditor);
  }

  function syncCodeLineMarkerDrafts(attrs: Record<CodeLineMarker, string>) {
    codeLineHighlights = normalizeHighlightLines(attrs.highlightLines);
    codeAdditionLines = normalizeHighlightLines(attrs.additionLines);
    codeDeletionLines = normalizeHighlightLines(attrs.deletionLines);
  }

  function lineSetFromRange(value: unknown): Set<number> {
    const lines = new Set<number>();
    const normalized = normalizeHighlightLines(value);

    for (const token of normalized.split(",")) {
      if (!token) {
        continue;
      }

      const [startValue, endValue] = token.split("-").map(Number);
      const start = Number.isFinite(startValue) ? startValue : 0;
      const end = Number.isFinite(endValue) ? endValue : start;

      for (let line = start; line <= end; line += 1) {
        if (line > 0) {
          lines.add(line);
        }
      }
    }

    return lines;
  }

  function compactLineSet(lines: Set<number>) {
    const sorted = [...lines].sort((a, b) => a - b);
    const ranges: string[] = [];
    let start = sorted[0];
    let previous = sorted[0];

    for (const line of sorted.slice(1)) {
      if (line === previous + 1) {
        previous = line;
        continue;
      }

      ranges.push(start === previous ? `${start}` : `${start}-${previous}`);
      start = line;
      previous = line;
    }

    if (start !== undefined && previous !== undefined) {
      ranges.push(start === previous ? `${start}` : `${start}-${previous}`);
    }

    return ranges.join(",");
  }

  function removeLines(target: Set<number>, lines: Set<number>) {
    for (const line of lines) {
      target.delete(line);
    }
  }

  function normalizeCodeLineMarkers(
    attrs: Record<CodeLineMarker, unknown>,
    winner?: CodeLineMarker,
  ): Record<CodeLineMarker, string> {
    const highlightLines = lineSetFromRange(attrs.highlightLines);
    const additionLines = lineSetFromRange(attrs.additionLines);
    const deletionLines = lineSetFromRange(attrs.deletionLines);

    if (winner === "highlightLines") {
      removeLines(additionLines, highlightLines);
      removeLines(deletionLines, highlightLines);
    } else if (winner === "additionLines") {
      removeLines(highlightLines, additionLines);
      removeLines(deletionLines, additionLines);
    } else if (winner === "deletionLines") {
      removeLines(highlightLines, deletionLines);
      removeLines(additionLines, deletionLines);
    } else {
      removeLines(additionLines, deletionLines);
      removeLines(highlightLines, deletionLines);
      removeLines(highlightLines, additionLines);
    }

    return {
      highlightLines: compactLineSet(highlightLines),
      additionLines: compactLineSet(additionLines),
      deletionLines: compactLineSet(deletionLines),
    };
  }

  function toggleLinesInRange(value: unknown, range: CodeLineRange) {
    const lines = lineSetFromRange(value);
    let allLinesActive = true;

    for (let line = range.fromLine; line <= range.toLine; line += 1) {
      if (!lines.has(line)) {
        allLinesActive = false;
        break;
      }
    }

    for (let line = range.fromLine; line <= range.toLine; line += 1) {
      if (allLinesActive) {
        lines.delete(line);
      } else {
        lines.add(line);
      }
    }

    return compactLineSet(lines);
  }

  function isCodeLineRangeActive(value: unknown, range: CodeLineRange) {
    const lines = lineSetFromRange(value);

    for (let line = range.fromLine; line <= range.toLine; line += 1) {
      if (!lines.has(line)) {
        return false;
      }
    }

    return true;
  }

  function codeLineMarkerLabel(marker: CodeLineMarker) {
    if (marker === "additionLines") {
      return "추가줄";
    }

    if (marker === "deletionLines") {
      return "삭제줄";
    }

    return "강조줄";
  }

  function closestCodePre(target: EventTarget | null): HTMLElement | undefined {
    if (!(target instanceof Element)) {
      return undefined;
    }

    const pre = target.closest("pre.dc-editor-code");

    return pre instanceof HTMLElement ? pre : undefined;
  }

  function closestEditableBlockLabelElement(target: EventTarget | null): HTMLElement | undefined {
    if (!(target instanceof Element)) {
      return undefined;
    }

    const tutorialLabel = target.closest(
      ".dc-tutorial-head, .dc-tutorial-number, .dc-tutorial-title",
    );
    if (tutorialLabel) {
      const tutorialStep = tutorialLabel.closest(".dc-tutorial-step");
      return tutorialStep instanceof HTMLElement ? tutorialStep : undefined;
    }

    if (target.closest(".dc-tutorial-body")) {
      return undefined;
    }

    const element = target.closest(
      [".dc-hero-block", ".dc-summary-box", ".dc-callout", ".dc-comparison-column"].join(","),
    );

    return element instanceof HTMLElement ? element : undefined;
  }

  function closestEditableLinkElement(target: EventTarget | null): HTMLElement | undefined {
    if (!(target instanceof Element)) {
      return undefined;
    }

    const element = target.closest(
      ["a[href]", "a[data-dc-cta-button]", "[data-dc-link-box]", "[data-dc-reference-item]"].join(
        ",",
      ),
    );

    return element instanceof HTMLElement ? element : undefined;
  }

  function codeFilenameBarHeight(pre: HTMLElement) {
    const parsedPaddingTop = Number.parseFloat(getComputedStyle(pre).paddingTop);

    return Number.isFinite(parsedPaddingTop) ? parsedPaddingTop : 0;
  }

  function isCodeFilenameBarEvent(pre: HTMLElement, event: MouseEvent) {
    if (!pre.hasAttribute("data-filename")) {
      return false;
    }

    const rect = pre.getBoundingClientRect();
    const headerHeight = codeFilenameBarHeight(pre);

    return (
      headerHeight > 0 && event.clientY >= rect.top && event.clientY <= rect.top + headerHeight
    );
  }

  function codeBlockAtPosition(view: EditorView, pos: number) {
    const resolved = view.state.doc.resolve(pos);

    for (let depth = resolved.depth; depth > 0; depth -= 1) {
      const node = resolved.node(depth);

      if (node.type.name === "codeBlock") {
        return {
          node,
          pos: resolved.before(depth),
        };
      }
    }

    return undefined;
  }

  function codeBlockFromPre(view: EditorView, pre: HTMLElement) {
    const rect = pre.getBoundingClientRect();
    const headerHeight = codeFilenameBarHeight(pre);
    const position = view.posAtCoords({
      left: rect.left + Math.min(Math.max(rect.width - 4, 4), 18),
      top: rect.top + headerHeight + 1,
    });

    return position ? codeBlockAtPosition(view, position.pos) : undefined;
  }

  function clickedCodeLine(pre: HTMLElement, lineCount: number, event: MouseEvent) {
    const code = pre.querySelector("code") ?? pre;
    const rect = code.getBoundingClientRect();
    const style = getComputedStyle(code);
    const fontSize = Number.parseFloat(style.fontSize);
    const parsedLineHeight = Number.parseFloat(style.lineHeight);
    const lineHeight = Number.isFinite(parsedLineHeight) ? parsedLineHeight : fontSize * 1.4;
    const y = event.clientY - rect.top + pre.scrollTop;
    const line = Math.floor(Math.max(0, y) / lineHeight) + 1;

    return Math.max(1, Math.min(lineCount, line));
  }

  function selectedCodeLineRange(
    view: EditorView,
    codeBlock: { node: ProseMirrorNode; pos: number },
    clickedLine: number,
  ): CodeLineRange | undefined {
    const selection = view.state.selection;

    if (selection.empty) {
      return undefined;
    }

    const contentStart = codeBlock.pos + 1;
    const contentEnd = contentStart + codeBlock.node.content.size;

    if (selection.from < contentStart || selection.to > contentEnd) {
      return undefined;
    }

    const range = selectedCodeLineRangeFromOffsets(
      codeBlock.node.textContent,
      selection.from - contentStart,
      selection.to - contentStart,
    );

    if (!range || !codeLineRangeContains(range, clickedLine)) {
      return undefined;
    }

    return range;
  }

  async function focusCodeFilenameInput() {
    await tick();
    codeFilenameInput?.focus();
    codeFilenameInput?.select();
  }

  async function focusBlockLabelInput() {
    await tick();
    blockLabelInput?.focus();
    blockLabelInput?.select();
  }

  async function focusLinkInput() {
    await tick();
    linkInput?.focus();
    linkInput?.select();
  }

  function linkMarkHrefAtPosition(view: EditorView, pos: number) {
    const linkType = view.state.schema.marks.link;

    if (!linkType) {
      return undefined;
    }

    const safePos = Math.max(0, Math.min(view.state.doc.content.size, pos));
    const resolvedPos = view.state.doc.resolve(safePos);
    const marks = [
      ...resolvedPos.marks(),
      ...(resolvedPos.nodeAfter?.marks ?? []),
      ...(resolvedPos.nodeBefore?.marks ?? []),
    ];
    const linkMark = marks.find((mark) => mark.type === linkType);

    return linkMark ? hrefFromAttributes(linkMark.attrs) : undefined;
  }

  function editableLinkHrefFromElement(element: HTMLElement) {
    return (
      normalizeEditableLinkHref(element.getAttribute("data-href") ?? "") ??
      normalizeEditableLinkHref(element.getAttribute("href") ?? "")
    );
  }

  function editableHrefNodeTargetFromElement(
    view: EditorView,
    element: HTMLElement,
  ): { pos: number; href: string } | undefined {
    try {
      const pos = view.posAtDOM(element, 0);
      const target = editableHrefNodeTargetFromResolvedPos(
        view.state.doc.resolve(Math.max(0, Math.min(view.state.doc.content.size, pos + 1))),
      );

      if (target) {
        return target;
      }
    } catch {
      return undefined;
    }

    return undefined;
  }

  function openCodeFilenameEditorFromEvent(view: EditorView, event: MouseEvent) {
    const pre = closestCodePre(event.target);

    if (!pre || !isCodeFilenameBarEvent(pre, event)) {
      return false;
    }

    const codeBlock = codeBlockFromPre(view, pre);

    if (!codeBlock) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    closeCodeLineContextMenu();
    activeToolPanel = "code";
    codeFilename = normalizeCodeFilename(codeBlock.node.attrs.filename);

    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, codeBlock.pos)));
    void focusCodeFilenameInput();

    return true;
  }

  function openEditableLinkFromEvent(view: EditorView, event: MouseEvent) {
    const element = closestEditableLinkElement(event.target);

    if (!element) {
      return false;
    }

    const position = view.posAtCoords({
      left: event.clientX,
      top: event.clientY,
    });
    const nodeTarget =
      editableHrefNodeTargetFromElement(view, element) ??
      (position
        ? editableHrefNodeTargetFromResolvedPos(view.state.doc.resolve(position.pos))
        : undefined);
    const markHref = position ? linkMarkHrefAtPosition(view, position.pos) : undefined;
    const href = nodeTarget?.href ?? markHref ?? editableLinkHrefFromElement(element);

    if (!href) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    closeCodeLineContextMenu();
    isLinkPanelOpen = true;
    linkError = false;
    linkDraft = href;

    if (nodeTarget) {
      view.dispatch(
        view.state.tr
          .setSelection(NodeSelection.create(view.state.doc, nodeTarget.pos))
          .scrollIntoView(),
      );
    } else if (position) {
      const safePos = Math.max(0, Math.min(view.state.doc.content.size, position.pos));
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, safePos)).scrollIntoView(),
      );
    }

    void focusLinkInput();

    return true;
  }

  function openBlockLabelEditorFromEvent(view: EditorView, event: MouseEvent) {
    if (closestCodePre(event.target)) {
      return false;
    }

    const element = closestEditableBlockLabelElement(event.target);
    let target: (EditableBlockLabelTarget & { label: string }) | null = null;

    if (element) {
      try {
        const pos = view.posAtDOM(element, 0);
        target = findEditableBlockLabelTargetFromResolvedPos(
          view.state.doc.resolve(Math.max(0, Math.min(view.state.doc.content.size, pos + 1))),
        );
      } catch {
        target = null;
      }
    }

    const position = view.posAtCoords({
      left: event.clientX,
      top: event.clientY,
    });

    if (!target && !position) {
      return false;
    }

    target ??= findEditableBlockLabelTargetFromResolvedPos(
      view.state.doc.resolve(position?.pos ?? 0),
    );

    if (!target) {
      return false;
    }

    event.preventDefault();
    event.stopPropagation();
    closeCodeLineContextMenu();
    activeToolPanel = "blocks";
    syncBlockLabelTarget(target);
    void focusBlockLabelInput();

    return true;
  }

  function openCodeLineContextMenu(view: EditorView, event: MouseEvent) {
    const pre = closestCodePre(event.target);

    if (!pre) {
      codeLineContextMenu = null;
      return false;
    }

    const position = view.posAtCoords({
      left: event.clientX,
      top: event.clientY,
    });

    if (!position) {
      return false;
    }

    const codeBlock = codeBlockAtPosition(view, position.pos);

    if (!codeBlock) {
      return false;
    }

    event.preventDefault();
    const lineCount = Math.max(1, codeBlock.node.textContent.split("\n").length);
    const clickedLine = clickedCodeLine(pre, lineCount, event);
    const range = selectedCodeLineRange(view, codeBlock, clickedLine) ?? {
      fromLine: clickedLine,
      toLine: clickedLine,
    };

    codeLineContextMenu = {
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - 184)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - 160)),
      range,
      pos: codeBlock.pos,
    };

    return true;
  }

  function closeCodeLineContextMenu() {
    codeLineContextMenu = null;
  }

  function codeLineContextMenuActive(marker: CodeLineMarker) {
    if (!editor || !codeLineContextMenu) {
      return false;
    }

    const node = editor.state.doc.nodeAt(codeLineContextMenu.pos);

    if (!node) {
      return false;
    }

    return isCodeLineRangeActive(
      normalizeCodeLineMarkers({
        highlightLines: node.attrs.highlightLines,
        additionLines: node.attrs.additionLines,
        deletionLines: node.attrs.deletionLines,
      })[marker],
      codeLineContextMenu.range,
    );
  }

  function toggleCodeLineMarker(marker: CodeLineMarker) {
    if (!editor || !codeLineContextMenu) {
      return;
    }

    const node = editor.state.doc.nodeAt(codeLineContextMenu.pos);

    if (!node || node.type.name !== "codeBlock") {
      closeCodeLineContextMenu();
      return;
    }

    const nextMarkerAttrs = normalizeCodeLineMarkers(
      {
        highlightLines: node.attrs.highlightLines,
        additionLines: node.attrs.additionLines,
        deletionLines: node.attrs.deletionLines,
        [marker]: toggleLinesInRange(node.attrs[marker], codeLineContextMenu.range),
      },
      marker,
    );

    editor.view.dispatch(
      editor.state.tr
        .setNodeMarkup(codeLineContextMenu.pos, undefined, {
          ...node.attrs,
          ...nextMarkerAttrs,
        })
        .scrollIntoView(),
    );

    syncCodeLineMarkerDrafts(nextMarkerAttrs);
    refreshEditorState(editor);
    closeCodeLineContextMenu();
  }

  function applyCallout(kind: CalloutKind) {
    editorCommands.applyCallout(kind, activeCalloutColor);
  }

  function applySelectedCallout() {
    applyCallout(activeCalloutKind);
  }

  function updateActiveCalloutColor(kind = activeCalloutKind) {
    activeCalloutKind = kind;
    activeCalloutColor = normalizeCalloutToneColor(activeCalloutColor, kind);

    if (!editor) {
      return;
    }

    const trackedTarget = blockLabelTarget;
    const didRetargetTrackedCallout =
      trackedTarget !== null &&
      editorCommands.retargetCalloutAtPosition(editor, trackedTarget.pos, kind, activeCalloutColor);

    if (!didRetargetTrackedCallout) {
      editorCommands.retargetActiveCallout(editor, kind, activeCalloutColor);
    }

    refreshEditorState(editor);

    if (didRetargetTrackedCallout && trackedTarget) {
      const node = editor.state.doc.nodeAt(trackedTarget.pos);
      const label = normalizeBlockLabel(node?.attrs.label) || defaultCalloutLabel(kind);

      syncBlockLabelTarget({
        type: calloutNodeNameByKind[kind],
        pos: trackedTarget.pos,
        fallback: defaultCalloutLabel(kind),
        attrName: "label",
        label,
      });
    }
  }

  function applyCalloutPresetColor(kind: CalloutKind, color: string) {
    activeCalloutColor = normalizeCalloutToneColor(color, kind);
    updateActiveCalloutColor(kind);
  }

  function calloutSwatchColor(kind: CalloutKind, color: string) {
    return activeCalloutKind === kind ? activeCalloutColor : color;
  }

  function updateCalloutPickerColor() {
    updateActiveCalloutColor(activeCalloutKind);
  }

  function openCalloutColorPicker(kind: CalloutKind, color: string) {
    activeCalloutColor = normalizeCalloutToneColor(color, kind);
    activeCalloutKind = kind;

    if (!calloutColorInput) {
      return;
    }

    if (typeof calloutColorInput.showPicker === "function") {
      calloutColorInput.showPicker();
      return;
    }

    calloutColorInput.click();
  }

  function selectedText() {
    return editorCommands.selectedText();
  }

  function applyLinkBox() {
    const href = normalizeEditableLinkHref(linkDraft) ?? normalizeEditableLinkHref(selectedText());

    if (!href) {
      isLinkPanelOpen = true;
      linkError = true;
      return;
    }

    linkError = false;
    linkDraft = href;
    editorCommands.applyLinkBox(href);
  }

  function applySectionHeading() {
    editorCommands.applySectionHeading();
  }

  function applyQuote() {
    const nextQuoteStyle = normalizeQuoteStyle(quoteStyle);
    quoteStyle = nextQuoteStyle;
    editorCommands.applyQuote(nextQuoteStyle);
  }

  function updateActiveQuoteStyle() {
    const nextQuoteStyle = normalizeQuoteStyle(quoteStyle);
    quoteStyle = nextQuoteStyle;

    editorCommands.updateActiveQuoteStyle(nextQuoteStyle);
  }

  function applyCtaButton() {
    const selection = selectedText();
    const href = normalizeEditableLinkHref(linkDraft) ?? normalizeEditableLinkHref(selection);

    if (!href) {
      isLinkPanelOpen = true;
      linkError = true;
      return;
    }

    const fallbackLabel = normalizeEditableLinkHref(selection)
      ? "바로가기"
      : selection || "바로가기";

    linkError = false;
    linkDraft = href;
    editorCommands.applyCtaButton(href, fallbackLabel);
  }

  function applyCtaGroup() {
    const layout = normalizeCtaGroupLayout(ctaGroupLayout);
    ctaGroupLayout = layout;

    editorCommands.applyCtaGroup(layout);
  }

  function updateActiveCtaGroupLayout() {
    const layout = normalizeCtaGroupLayout(ctaGroupLayout);
    ctaGroupLayout = layout;

    editorCommands.updateActiveCtaGroupLayout(layout);
  }

  function applyReferenceList() {
    editorCommands.applyReferenceList();
  }

  function applySummaryBox() {
    editorCommands.applySummaryBox();
  }

  function applyHeroBlock() {
    editorCommands.applyHeroBlock();
  }

  function applyTutorialBlock() {
    editorCommands.applyTutorialBlock(tutorialBlockTarget?.pos);
  }

  function applyComparisonBlock() {
    editorCommands.applyComparisonBlock();
  }

  function setSelectedBlockAppearance(values: Partial<BlockAppearance>) {
    runEditorCommand((current) => updateBlockAppearance(current, values));
  }

  function insertPaletteBlock(kind: PaletteBlockKind, point?: { x: number; y: number }) {
    if (!editor || !isPaletteBlockKind(kind)) return;
    if (point) {
      // Safari may flush a pending native selection when focus() runs inside a
      // command chain. Focus before constructing the insertion transaction.
      editor.view.focus();
      const position = editor.view.posAtCoords({ left: point.x, top: point.y });
      if (!position) return;
      editor.commands.setTextSelection(position.pos);
    }
    activeToolPanel = kind === "code" ? "code" : "blocks";
    switch (kind) {
      case "heading":
        runEditorCommand((current) => current.chain().focus().setHeading({ level: 1 }).run());
        break;
      case "paragraph":
        runEditorCommand((current) => current.chain().focus().setParagraph().run());
        break;
      case "summary":
        applySummaryBox();
        break;
      case "quote":
        applyQuote();
        break;
      case "code":
        if (!isActive("codeBlock")) applyCodeBlock();
        break;
      case "link":
        openLinkPanel();
        break;
      case "hero":
        applyHeroBlock();
        break;
      case "callout":
        applySelectedCallout();
        break;
      case "comparison":
        applyComparisonBlock();
        break;
      case "tutorial":
        applyTutorialBlock();
        break;
      case "references":
        applyReferenceList();
        break;
      case "cta":
        applyCtaButton();
        break;
      case "ctaGroup":
        applyCtaGroup();
        break;
      case "divider":
        runEditorCommand((current) => current.chain().focus().setHorizontalRule().run());
        break;
    }
  }

  function setLink() {
    if (!editor) {
      return;
    }

    const href = normalizeEditableLinkHref(linkDraft);
    if (!href) {
      linkError = true;
      return;
    }

    linkError = false;
    linkDraft = href;
    editorCommands.setLink(href);
  }

  function unsetLink() {
    linkError = false;
    linkDraft = "";
    editorCommands.unsetLink();
  }

  function openLinkPanel() {
    if (!editor) {
      return;
    }
    linkDraft = selectedLinkHref(editor);
    linkError = false;
    isLinkPanelOpen = true;
  }

  function toggleLinkPanel() {
    if (isLinkPanelOpen) {
      isLinkPanelOpen = false;
    } else {
      openLinkPanel();
      void focusLinkInput();
    }
  }

  function setTextColor(color: string) {
    if (!color) {
      editorCommands.setTextColor("");
      return;
    }
    const safety = editorThemeColorSafety[documentTheme];
    const readableColor = sanitizeReadableTextColor(color, safety.background, safety.fallback);

    editorCommands.setTextColor(readableColor);
  }

  function setFontSize(value: string) {
    editorCommands.setFontSize(value);
  }

  function setFontFamily(value: string) {
    selectionFontFamily = value;
    editorCommands.setFontFamily(value);
  }

  async function resetDraft() {
    if (!window.confirm("현재 글을 모두 지우고 빈 문서로 초기화할까?")) {
      return;
    }

    if (!(await checkpointCurrentDraftBeforeReplacement())) {
      return;
    }

    replaceEditorDocument(emptyDocument, defaultDraftPreferences());
    isLinkPanelOpen = false;
    linkDraft = "";
    linkError = false;
    draftHistoryController.markBaseline();
  }

  async function applyExampleTemplate() {
    if (!window.confirm("현재 글을 예시 템플릿으로 바꿀까?")) {
      return;
    }

    if (!(await checkpointCurrentDraftBeforeReplacement())) {
      return;
    }
    replaceEditorDocument(sampleDocument, defaultDraftPreferences());
    isLinkPanelOpen = false;
    linkDraft = "";
    linkError = false;
    draftHistoryController.markBaseline();
  }

  async function applyWritingTemplate(id: WritingTemplateId) {
    const template = writingTemplates.find((item) => item.id === id);
    if (!template || !window.confirm(`현재 글을 ${template.label} 템플릿으로 바꿀까요?`)) return;
    if (!(await checkpointCurrentDraftBeforeReplacement())) return;
    replaceEditorDocument(createWritingTemplate(id), defaultDraftPreferences());
    isLinkPanelOpen = false;
    linkDraft = "";
    linkError = false;
    draftHistoryController.markBaseline();
  }

  async function copyPreview() {
    return copyTasks.run("preview", async () => {
      const operation = copyFeedback.begin("preview", (value) => {
        copyState = value;
      });
      if (!operation) return;
      const snapshot = capturePublication();
      const document = snapshot.document.toJSON();
      const plainText = exportDocumentToPlainText(document);
      const isCurrent = () => operation.isCurrent() && matchesCurrentPublication(snapshot);
      await copyDcPreview({
        document,
        exportOptions: snapshot.options,
        renderDocument: (_document, options) =>
          exportSession.exportSnapshot(snapshot.document, options),
        plainText,
        onCopied(value) {
          if (operation.isCurrent())
            rememberCopiedOutput({ snapshot, html: value }, plainText, "preview");
        },
        isCurrent,
        setManualHtml(value) {
          if (isCurrent()) failedCopyOutput = value ? { snapshot, html: value } : undefined;
        },
        setState: operation.setState,
        scheduleReset: operation.scheduleReset,
      });
    });
  }

  async function copySourceHtml() {
    const output = previewOutput;
    if (!output || !canCopySource) return;
    return copyPublishedHtml(
      { snapshot: output.snapshot, html: output.article.toHtml() },
      "source",
    );
  }

  async function copyPreviewPng(render: () => Promise<Blob>): Promise<"copied" | Blob | undefined> {
    if (!canCopySource || isCopyDisabled) return;
    let result: "copied" | Blob | undefined;
    await copyTasks.run("png", async () => {
      result = await copyPngWithFallback(render());
    });
    return result;
  }

  async function copyPublishedHtml(output: RenderedPublication, channel: CopiedOutput["channel"]) {
    return copyTasks.run(channel, async () => {
      const operation = copyFeedback.begin(channel, (value) => {
        if (channel === "source") sourceCopyState = value;
        else copyState = value;
      });
      if (!operation) return;
      const plainText = exportDocumentToPlainText(output.snapshot.document.toJSON());
      failedCopyOutput = undefined;
      await copyRenderedHtml({
        html: output.html,
        channel,
        plainText,
        onCopied() {
          if (operation.isCurrent()) rememberCopiedOutput(output, plainText, channel);
        },
        onFailed() {
          if (operation.isCurrent()) failedCopyOutput = output;
        },
        setState: operation.setState,
        scheduleReset: operation.scheduleReset,
      });
    });
  }

  function retryFailedCopy(channel: CopiedOutput["channel"]) {
    const output = failedCopyOutput;
    if (output) return copyPublishedHtml(output, channel);
    return channel === "preview" ? copyPreview() : copySourceHtml();
  }

  function rememberCopiedOutput(
    { snapshot, html }: RenderedPublication,
    plainText: string,
    channel: CopiedOutput["channel"],
  ) {
    const output = createCopiedOutput(
      snapshot.document.toJSON(),
      snapshot.preferences,
      html,
      plainText,
      channel,
    );
    if (!output) return;
    const id = snapshot.draftId;
    const turn = id === activeDraftId ? ++copyTurn : copyTurn;
    if (id === activeDraftId) {
      lastCopiedOutput = output;
      copiedOutputError = "";
      savedOutputCopyState = "idle";
    }
    if (!id || !draftRepository) {
      copiedOutputPersisted = false;
      return;
    }
    void draftRepository.writeCopy(id, output).then(
      () => {
        announceDraftChange(id, "copy");
        if (id === activeDraftId && turn === copyTurn) copiedOutputPersisted = true;
      },
      () => {
        if (id === activeDraftId && turn === copyTurn) copiedOutputPersisted = false;
      },
    );
  }

  async function copySavedOutput() {
    const output = lastCopiedOutput;
    if (!output) return;
    return copyTasks.run("saved", async () => {
      const operation = copyFeedback.begin("saved", (value) => {
        if (lastCopiedOutput === output) savedOutputCopyState = value;
      });
      if (!operation) return;
      operation.setState("idle");
      try {
        if (output.channel === "source") await copyPlainText(output.html);
        else await copyDcHtml(output.html, output.plainText);
        operation.setState("copied");
        operation.scheduleReset(operation.setState, 1300);
      } catch {
        operation.setState("error");
      }
    });
  }

  async function restoreCopiedOutput() {
    const output = lastCopiedOutput;
    if (!output) return;
    if (!validateStoredDocument(output.draft.document)) {
      copiedOutputError = storageLoadError;
      return;
    }
    if (
      !window.confirm(
        "현재 글을 마지막 복사 당시의 글로 바꿀까요? 현재 글은 초안 기록에 보관합니다.",
      )
    )
      return;
    if (!(await checkpointCurrentDraftBeforeReplacement())) {
      copiedOutputError = "현재 글을 초안 기록에 보관하지 못했습니다. 먼저 파일로 저장해 주세요.";
      return;
    }
    replaceEditorDocument(output.draft.document, output.draft.preferences);
    draftHistoryController.markBaseline();
    isCopiedOutputOpen = false;
    copiedOutputError = "";
  }

  async function forgetCopiedOutput() {
    const id = activeDraftId;
    const turn = ++copyTurn;
    try {
      if (id && draftRepository) {
        await draftRepository.writeCopy(id);
        announceDraftChange(id, "copy");
      }
      if (id !== activeDraftId || turn !== copyTurn) return;
      lastCopiedOutput = undefined;
      isCopiedOutputOpen = false;
      copiedOutputError = "";
    } catch {
      if (id === activeDraftId)
        copiedOutputError = "복사 기록을 지우지 못했습니다. 브라우저 저장소를 확인해 주세요.";
    }
  }

  async function copyLlmAuthoringGuide() {
    return copyTasks.run("guide", async () => {
      const operation = copyFeedback.begin("guide", (value) => {
        llmPromptCopyState = value;
      });
      if (!operation) return;
      await copyPlainTextWithState({
        text: llmAuthoringPrompt,
        setState: operation.setState,
        scheduleReset: operation.scheduleReset,
      });
    });
  }

  async function generateMarkdownWithLlm() {
    if (isLlmGenerateDisabled) return;
    await llmRequest.generate({
      apiKey: llmApiKey,
      model: llmModel,
      openRouterMaxTokenField: openRouterModels.find((model) => model.id === llmModel.trim())
        ?.maxTokenField,
      userPrompt: llmUserPrompt,
      authoringPrompt: llmAuthoringPrompt,
      siteUrl: "https://0disoft.github.io/dc-code-paste/",
      appTitle: "dc-code-paste",
    });
  }

  function toggleToolPanel(panel: ToolPanelId) {
    activeToolPanel = activeToolPanel === panel ? null : panel;
  }

  function guardEditorTransfer(event: Event, data: DataTransfer | null) {
    editorTransferTooLarge =
      data !== null &&
      (data.getData("text/html").length > 1_500_000 ||
        (data.getData("text/plain") || data.getData("Text") || data.getData("text/uri-list"))
          .length > 200_000);
    if (!editorTransferTooLarge) return false;
    event.preventDefault();
    return true;
  }

  onDestroy(() => {
    copyTasks.dispose();
    copyFeedback.dispose();
    llmRequest.dispose();
    llmModels.dispose();
    clearScheduledPreviewRender();
    exportSession.dispose();
    void flushScheduledDraftPersist().finally(() => {
      draftPersistence.dispose();
      draftRepository?.close();
    });
    draftHistoryController.dispose();
    presetController.dispose();
  });

  onMount(() => {
    let openingDraftRepository: DraftRepository | undefined;
    const closeFloatingMenus = () => closeCodeLineContextMenu();
    const flushDraftOnPageExit = () => {
      const pending = draftPersistence.captureExit();
      const clear = pending && stageDraftExit(pending, exitStores());
      void flushScheduledDraftPersist().then((saved) => {
        if (saved) clear?.();
      });
    };
    try {
      draftChannel = new BroadcastChannel(draftWorkspaceSignalKey);
      draftChannel.onmessage = (event: MessageEvent<DraftSignal>) => {
        void receiveDraftChange(event.data);
      };
    } catch {
      // A lightweight storage event carries the notification when needed.
    }
    const handleDraftStorageEvent = (event: StorageEvent) => {
      if (event.key === writingDefaultsStorageKey || event.key === null) {
        rememberedWritingAppearance = readWritingDefaults(draftStorage());
        writingDefaultsStatus = "idle";
      }
      if (event.key === draftWorkspaceSignalKey && event.newValue) {
        try {
          void receiveDraftChange(JSON.parse(event.newValue) as DraftSignal);
        } catch {
          /* Ignore unrelated writes. */
        }
      }
    };
    const flushDraftWhenHidden = () => {
      if (document.visibilityState === "hidden") {
        flushScheduledDraftPersist();
      }
    };
    const closePanelsOnOutsidePointer = (event: PointerEvent) => {
      const target = event.target;

      if (!(target instanceof Element)) {
        return;
      }

      if (
        target.closest(".toolbar-shell") ||
        target.closest("[data-markdown-trigger]") ||
        target.closest(".link-editor") ||
        target.closest("[data-link-panel-toggle]") ||
        target.closest(".code-line-context-menu") ||
        target.closest(".markdown-panel") ||
        target.closest(".llm-panel") ||
        target.closest("#ai-candidate-review") ||
        target.closest(".storage-panel")
      ) {
        return;
      }

      if (
        isLinkPanelOpen ||
        isMarkdownPanelOpen ||
        isLlmPanelOpen ||
        isStoragePanelOpen ||
        activeToolPanel
      ) {
        closeTransientPanels();
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isComposingKeyEvent(event)) {
        if (
          codeLineContextMenu ||
          isLinkPanelOpen ||
          isMarkdownPanelOpen ||
          isLlmPanelOpen ||
          isStoragePanelOpen ||
          activeToolPanel ||
          renameTarget
        ) {
          event.preventDefault();
          closeTransientPanels();
        }
      }
    };

    window.addEventListener("pointerdown", closePanelsOnOutsidePointer);
    window.addEventListener("resize", closeFloatingMenus);
    window.addEventListener("scroll", closeFloatingMenus, true);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("pagehide", flushDraftOnPageExit);
    window.addEventListener("storage", handleDraftStorageEvent);
    document.addEventListener("visibilitychange", flushDraftWhenHidden);
    refreshPresetSnapshots();

    async function openEditorDraftRepository(storage: Storage | undefined) {
      try {
        const repository = createDraftRepository(window.indexedDB, storage);
        openingDraftRepository = repository;
        await repository.ready();
        return repository;
      } catch {
        return undefined;
      }
    }

    const editorMountController = createArticleEditorMount({
      getHost: () => editorHost,
      beginDocumentLoad() {
        const storage = draftStorage();
        const openingRepository = openEditorDraftRepository(storage);
        return async (schema, isInactive) => {
          rememberedWritingAppearance = readWritingDefaults(storage);
          const validate = (snapshot: { document: JSONContent }) => {
            try {
              schema.nodeFromJSON(snapshot.document).check();
              return true;
            } catch {
              return false;
            }
          };
          try {
            const repository = await openingRepository;
            if (isInactive()) return documentJson;
            openingDraftRepository = undefined;
            draftRepository?.close();
            draftRepository = repository;
            if (!repository) throw new Error("Draft database is unavailable.");
            const view = await recoverExitedDraft(
              repository,
              await repository.initialize(
                createDraftSnapshot(
                  schema.nodeFromJSON(sampleDocument).toJSON(),
                  defaultDraftPreferences(),
                ),
                validate,
              ),
              validate,
            );
            if (isInactive()) return documentJson;
            if (!validate(view.snapshot)) throw new Error("Unsupported saved document.");
            activeDraftId = view.entry.id;
            lastCopiedOutput = view.copiedOutput;
            invalidDraftRaw = view.invalidLegacy ?? "";
            invalidDraftBackupKey = view.invalidLegacy ? "indexeddb" : "";
            draftHistoryController.initialize(view.history);
            draftPersistence.accept(view);
            const source = view.pending ?? view.snapshot;
            documentSnapshot = snapshotJson(source.document);
            applyDraftPreferences(source.preferences);
            markdownDraft = source.markdownDraft ?? "";
            aiCandidate = source.aiCandidate ?? "";
            void refreshDraftList();
          } catch {
            if (isInactive()) return documentJson;
            let legacy;
            try {
              const raw = storage?.getItem(draftStorageKey);
              legacy = raw ? parseDraftSnapshot(raw) : undefined;
            } catch {
              /* Missing storage still leaves an editable sample. */
            }
            if (legacy && validate(legacy)) {
              documentSnapshot = snapshotJson(legacy.document);
              applyDraftPreferences(legacy.preferences);
              markdownDraft = legacy.markdownDraft ?? "";
              aiCandidate = legacy.aiCandidate ?? "";
            }
            lastCopiedOutput = readCopiedOutput(storage);
            draftSaveState = "error";
            storageLoadError =
              "브라우저 초안 저장소를 열지 못했습니다. 초안 파일로 글을 보관할 수 있습니다.";
          }
          return documentJson;
        };
      },
      editorProps: {
        handleTripleClick: restoreRepeatedTextblockSelection,
        handleDrop: (_view, event) => {
          const kind = readPaletteDragKind(event.dataTransfer);
          if (!kind) return false;
          event.preventDefault();
          event.stopPropagation();
          endPaletteDrag();
          insertPaletteBlock(kind, { x: event.clientX, y: event.clientY });
          return true;
        },
        attributes: {
          class: "article-editor",
          spellcheck: "false",
        },
        handleDOMEvents: {
          paste: (_view, event) => guardEditorTransfer(event, event.clipboardData),
          drop: (view, event) => !view.dragging && guardEditorTransfer(event, event.dataTransfer),
          contextmenu: (view, event) => {
            if (!(event instanceof MouseEvent)) {
              return false;
            }

            return (
              openEditableLinkFromEvent(view, event) ||
              openCodeFilenameEditorFromEvent(view, event) ||
              openCodeLineContextMenu(view, event) ||
              openBlockLabelEditorFromEvent(view, event)
            );
          },
          dblclick: (view, event) =>
            event instanceof MouseEvent ? openCodeFilenameEditorFromEvent(view, event) : false,
        },
        handleClick: (view, pos, event) => {
          restoreClickedTextblockSelection(view, pos, event);
          closeCodeLineContextMenu();
          if (editor) {
            syncBlockLabelDraftFromPosition(editor, pos);
            syncTutorialBlockTargetFromPosition(editor, pos);
            syncCalloutColorDraftFromPosition(editor, pos);
          } else {
            syncBlockLabelTarget(
              findEditableBlockLabelTargetFromResolvedPos(view.state.doc.resolve(pos)),
            );
            tutorialBlockTarget = findTutorialBlockTargetFromResolvedPos(
              view.state.doc.resolve(pos),
            );
            const callout = selectedCalloutFromResolvedPos(view.state.doc.resolve(pos));

            if (callout) {
              activeCalloutKind = callout.kind;
              activeCalloutColor = callout.color;
            }
          }

          return false;
        },
      },
      onCreated(current) {
        editor = current;
        refreshEditorState(current);
        canPersistDraft = Boolean(activeDraftId);
      },
      onDocumentChange(current) {
        editorTransferTooLarge = false;
        refreshEditorState(current);
      },
      onTransaction: ({ editor: current, transaction, appendedTransactions }) => {
        let restoredPreferences = false;
        for (const tr of [transaction, ...appendedTransactions]) {
          if (pendingSentenceRelation && tr.docChanged) {
            const passage = mapSelectedRelationPassage(pendingSentenceRelation.passage, tr);
            if (passage) pendingSentenceRelation = { ...pendingSentenceRelation, passage };
            else {
              pendingSentenceRelation = undefined;
              sentenceRelationError = "처음 선택한 구간이 바뀌었습니다. 관계를 다시 시작해 주세요.";
            }
          }
          for (const step of tr.steps) {
            if (step instanceof DocumentPreferencesStep) {
              applyDraftPreferences(step.after);
              restoredPreferences = true;
            }
          }
        }
        // Tiptap skips onUpdate when only preferences changed and the content stayed equal.
        if (restoredPreferences && transaction.before.eq(current.state.doc))
          refreshEditorState(current);
      },
      onSelectionChange(current) {
        editorSelectionRevision++;
        syncBlockLabelDraft(current, true);
        syncTutorialBlockTarget(current);
        syncCalloutColorDraft(current);
        syncSelectionControls(current, true);
        editorSignal += 1;
      },
      setState(value) {
        editorMountState = value;
      },
      onFailure() {
        openingDraftRepository?.close();
        openingDraftRepository = undefined;
        editor = undefined;
        canPersistDraft = false;
      },
    });
    retryEditorMount = editorMountController.attempt;
    void editorMountController.attempt();

    return () => {
      editorMountController.dispose();
      openingDraftRepository?.close();
      openingDraftRepository = undefined;
      retryEditorMount = undefined;
      window.removeEventListener("resize", closeFloatingMenus);
      window.removeEventListener("scroll", closeFloatingMenus, true);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("pagehide", flushDraftOnPageExit);
      window.removeEventListener("storage", handleDraftStorageEvent);
      document.removeEventListener("visibilitychange", flushDraftWhenHidden);
      draftChannel?.close();
      draftChannel = undefined;
      window.removeEventListener("pointerdown", closePanelsOnOutsidePointer);
    };
  });

  $effect(() => {
    if (!previewVisible && !isCopiedOutputOpen) return;
    const snapshot = capturePublication();
    const immediately = previewJustOpened;
    previewJustOpened = false;
    const previous = untrack(() => (previewError ? undefined : previewOutput));
    if (previous && untrack(() => matchesCurrentPublication(previous.snapshot))) {
      previewOutput = { snapshot, article: previous.article };
      return;
    }
    previewRenderer.schedulePreviewRender(snapshot, immediately ? 0 : undefined);
    return clearScheduledPreviewRender;
  });

  $effect(() => {
    if (isStoragePanelOpen) void refreshDraftList();
  });

  $effect(() => {
    clearScheduledDraftPersist();

    if (!canPersistDraft) {
      return;
    }

    scheduleDraftPersist();
    return clearScheduledDraftPersist;
  });
  return {
    copySavedOutput,
    restoreCopiedOutput,
    forgetCopiedOutput,
    get lastCopiedOutput() {
      return lastCopiedOutput;
    },
    get copiedOutputPersisted() {
      return copiedOutputPersisted;
    },
    get copiedOutputError() {
      return copiedOutputError;
    },
    get savedOutputCopyState() {
      return savedOutputCopyState;
    },
    get copiedOutputChanges() {
      return lastCopiedOutput
        ? copiedOutputChanges(lastCopiedOutput, documentJson, currentDraftPreferences())
        : undefined;
    },
    get isCopiedOutputOpen() {
      return isCopiedOutputOpen;
    },
    get copiedOutputInitialView() {
      return copiedOutputInitialView;
    },
    openCopiedOutput(view: "current" | "returned" = "current") {
      if (!lastCopiedOutput) return;
      copiedOutputInitialView = view;
      isCopiedOutputOpen = true;
    },
    closeCopiedOutput() {
      isCopiedOutputOpen = false;
    },
    rememberCurrentWritingAppearance,
    forgetWritingAppearance,
    get rememberedWritingAppearance() {
      return rememberedWritingAppearance;
    },
    get writingDefaultsStatus() {
      return writingDefaultsStatus;
    },
    get areWritingDefaultsCurrent() {
      return (
        !!rememberedWritingAppearance &&
        JSON.stringify(normalizeWritingAppearance(currentWritingAppearance())) ===
          JSON.stringify(rememberedWritingAppearance)
      );
    },
    get selectionToolbarAction() {
      return selectionToolbarAction;
    },
    get editorSelectionRevision() {
      return editorSelectionRevision;
    },
    get documentSources() {
      void documentSnapshot;
      return readDocumentSources(editor?.state.doc);
    },
    navigateSentenceSource(href: string, from: number, to: number) {
      if (
        !editor ||
        !readDocumentSources(editor.state.doc).some(
          (source) =>
            source.href === href &&
            source.mentions.some((mention) => mention.from === from && mention.to === to),
        )
      )
        return false;
      const selected = editor.chain().focus().setTextSelection({ from, to }).run();
      if (selected)
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: false };
      return selected;
    },
    get sentenceSourceSelection() {
      void editorSignal;
      return readSelectionSentenceSource(editor?.state);
    },
    get sentenceSourceReview() {
      void editorSignal;
      return readSelectionSourceReview(editor?.state, readDocumentSources(editor?.state.doc));
    },
    reviewSentenceSource() {
      if (!editor) return false;
      const changed = setSelectionSourceReviewed(editor);
      if (changed) {
        refreshEditorState(editor);
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: true };
      }
      return changed;
    },
    setSentenceSource(source: SentenceSource | null) {
      if (!editor) return false;
      const changed = setSelectionSentenceSource(editor, source);
      if (changed) {
        refreshEditorState(editor);
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: true };
      }
      return changed;
    },
    get readingIntentSelection() {
      void editorSignal;
      return readSelectionReadingIntent(editor?.state);
    },
    get readingPassages() {
      void documentSnapshot;
      return readReadingPassages(editor?.state.doc);
    },
    get sentenceRelations() {
      void documentSnapshot;
      return readSentenceRelations(editor?.state.doc);
    },
    readingExperiment,
    writingPurpose,
    thoughtFragments,
    get selectedSentenceRelations() {
      void editorSignal;
      const selection = editor?.state.selection;
      if (!selection) return [];
      return readSentenceRelations(editor?.state.doc).filter((entry) =>
        [...entry.claim.parts, ...entry.related.parts].some((part) =>
          part.matches.some((anchor) =>
            selection.empty
              ? selection.from >= anchor.from && selection.from <= anchor.to
              : selection.from < anchor.to && selection.to > anchor.from,
          ),
        ),
      );
    },
    get sentenceRelationSelection() {
      void editorSignal;
      return selectedRelationPassage(editor?.state);
    },
    get pendingSentenceRelation() {
      return pendingSentenceRelation;
    },
    get sentenceRelationError() {
      return sentenceRelationError;
    },
    beginSentenceRelation(kind: SentenceRelationKind, name?: string) {
      const passage = selectedRelationPassage(editor?.state);
      if (!passage || !isSentenceRelationKind(kind)) return false;
      const label = kind === "custom" ? normalizeCustomRelationLabel(name) : null;
      if (kind === "custom" && !label) return false;
      pendingSentenceRelation = { kind, ...(label ? { label } : {}), passage };
      sentenceRelationError = "";
      selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: true };
      return true;
    },
    cancelSentenceRelation() {
      pendingSentenceRelation = undefined;
      sentenceRelationError = "";
    },
    connectSentenceRelation() {
      if (!editor || !pendingSentenceRelation) return false;
      const result = createSentenceRelationTransaction(
        editor.state,
        pendingSentenceRelation.passage,
        pendingSentenceRelation.kind,
        { label: pendingSentenceRelation.label },
      );
      if ("error" in result) {
        sentenceRelationError = result.error;
        return false;
      }
      pendingSentenceRelation = undefined;
      sentenceRelationError = "";
      editor.view.dispatch(result.transaction);
      editor.view.dispatch(closeHistory(editor.state.tr));
      refreshEditorState(editor);
      selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: true };
      return true;
    },
    removeSentenceRelation(id: string) {
      if (!editor) return false;
      const tr = removeSentenceRelationTransaction(editor.state, id);
      if (!tr) return false;
      editor.view.dispatch(tr);
      editor.view.dispatch(closeHistory(editor.state.tr));
      refreshEditorState(editor);
      return true;
    },
    navigateRelationAnchor(anchor: RelationAnchor) {
      if (!editor || !navigateRelationAnchor(editor, anchor)) return false;
      selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: false };
      return true;
    },
    get emphasisReview() {
      void documentSnapshot;
      return readEmphasisReview(editor?.state.doc);
    },
    get activeEmphasisPassage() {
      void editorSignal;
      const selection = editor?.state.selection;
      return readEmphasisReview(editor?.state.doc).passages.find(
        (passage) => selection && selection.from >= passage.from && selection.to <= passage.to,
      );
    },
    navigateEmphasisPassage(passage: EmphasisPassage) {
      if (!editor) return false;
      const selected = navigateEmphasisPassage(editor, passage);
      if (selected)
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: false };
      return selected;
    },
    get activeReadingPassage() {
      void editorSignal;
      const passages = readReadingPassages(editor?.state.doc);
      return passages[activeReadingPassage(passages, editor?.state.selection)];
    },
    navigateReadingPassage(passage: ReadingPassage) {
      if (!editor) return false;
      const selected = navigateReadingPassage(
        editor,
        passage,
        readReadingPassages(editor.state.doc),
      );
      if (selected)
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: false };
      return selected;
    },
    setReadingIntent(intent: ReadingIntent | null) {
      if (!editor) return false;
      const changed = setSelectionReadingIntent(editor, intent);
      if (changed) {
        refreshEditorState(editor);
        selectionToolbarAction = { revision: selectionToolbarAction.revision + 1, dismiss: true };
      }
      return changed;
    },
    get selectionTextStyle() {
      void editorSignal;
      return readSelectionTextStyle(editor?.state);
    },
    resetSelectionTextStyle() {
      runEditorCommand((current) =>
        current.chain().focus().unsetFontSize().unsetFontFamily().unsetColor().run(),
      );
    },
    get documentReplacementVersion() {
      return documentReplacementVersion;
    },
    get documentOutline() {
      void documentSnapshot;
      return editor ? documentOutline(editor.state.doc) : [];
    },
    get activeOutlineIndex() {
      void editorSignal;
      return activeOutlineIndex(editor);
    },
    navigateToBlock(index: number) {
      runEditorCommand((current) => navigateToBlock(current, index));
    },
    get selectedBlockActions() {
      void editorSignal;
      return availableBlockActions(editor);
    },
    runBlockAction(action: BlockAction) {
      runEditorCommand((current) => applyBlockAction(current, action));
    },
    get selectedBlockInfo() {
      void editorSignal;
      return selectedBlockInfo(editor);
    },
    setSelectedBlockAppearance,
    insertPaletteBlock,
    readDraftConflictReview,
    resolveDraftConflict,
    get draftSaveState() {
      return draftSaveState;
    },
    get draftLastSavedAt() {
      return draftLastSavedAt;
    },
    retryDraftSave,
    get invalidDraftRaw() {
      return invalidDraftRaw;
    },
    get invalidDraftBackupKey() {
      return invalidDraftBackupKey;
    },
    get invalidDraftDownloaded() {
      return invalidDraftDownloaded;
    },
    downloadInvalidDraft,
    exportDraftFile,
    importDraftFile,
    loadBackupHistory,
    exportWorkspaceBackup,
    reviewWorkspaceBackup,
    restoreWorkspaceBackup,
    draftTitle,
    resumeDraftSaving,
    get editorHost() {
      return editorHost;
    },
    set editorHost(value) {
      editorHost = value;
    },
    get editor() {
      return editor;
    },
    set editor(value) {
      editor = value;
    },
    get blockLabelInput() {
      return blockLabelInput;
    },
    set blockLabelInput(value) {
      blockLabelInput = value;
    },
    get codeFilenameInput() {
      return codeFilenameInput;
    },
    set codeFilenameInput(value) {
      codeFilenameInput = value;
    },
    get linkInput() {
      return linkInput;
    },
    set linkInput(value) {
      linkInput = value;
    },
    get documentJson() {
      return documentJson;
    },
    get documentSummary() {
      return documentSnapshot.summary();
    },
    get language() {
      return language;
    },
    set language(value) {
      language = value;
    },
    get theme() {
      return theme;
    },
    set theme(value) {
      changeDocumentPreferences({ theme: value });
    },
    get bodyFontSize() {
      return bodyFontSize;
    },
    set bodyFontSize(value) {
      changeDocumentPreferences({ bodyFontSize: value });
    },
    get selectionFontSize() {
      return selectionFontSize;
    },
    set selectionFontSize(value) {
      selectionFontSize = value;
    },
    get quoteStyle() {
      return quoteStyle;
    },
    set quoteStyle(value) {
      quoteStyle = value;
    },
    get ctaGroupLayout() {
      return ctaGroupLayout;
    },
    set ctaGroupLayout(value) {
      ctaGroupLayout = value;
    },
    get activeCalloutKind() {
      return activeCalloutKind;
    },
    set activeCalloutKind(value) {
      activeCalloutKind = value;
    },
    get activeCalloutColor() {
      return activeCalloutColor;
    },
    set activeCalloutColor(value) {
      activeCalloutColor = value;
    },
    get codeFontSize() {
      return codeFontSize;
    },
    set codeFontSize(value) {
      changeDocumentPreferences({ codeFontSize: value });
    },
    get codeLineHighlights() {
      return codeLineHighlights;
    },
    set codeLineHighlights(value) {
      codeLineHighlights = value;
    },
    get codeAdditionLines() {
      return codeAdditionLines;
    },
    set codeAdditionLines(value) {
      codeAdditionLines = value;
    },
    get codeDeletionLines() {
      return codeDeletionLines;
    },
    set codeDeletionLines(value) {
      codeDeletionLines = value;
    },
    get codeFilename() {
      return codeFilename;
    },
    set codeFilename(value) {
      codeFilename = value;
    },
    get showLineNumbers() {
      return showLineNumbers;
    },
    set showLineNumbers(value) {
      changeDocumentPreferences({ showLineNumbers: value });
    },
    get documentTheme() {
      return documentTheme;
    },
    set documentTheme(value) {
      changeDocumentPreferences({ documentTheme: value });
    },
    get readingLayout() {
      return readingLayout;
    },
    set readingLayout(value) {
      changeDocumentPreferences({ readingLayout: normalizeReadingLayout(value) });
    },
    get html() {
      return html;
    },
    get isRendering() {
      return isRendering;
    },
    set isRendering(value) {
      isRendering = value;
    },
    get previewError() {
      return previewError;
    },
    get editorMountState() {
      return editorMountState;
    },
    get editorTransferTooLarge() {
      return editorTransferTooLarge;
    },
    get previewMode() {
      return previewMode;
    },
    set previewMode(value) {
      previewMode = value;
      startFirstPreviewMeasure();
    },
    get previewArticle() {
      return previewArticle;
    },
    finishFirstPreviewMeasure,
    get copyState() {
      return copyState;
    },
    get isCopying() {
      return activeCopyChannel !== null;
    },
    get activeCopyChannel() {
      return activeCopyChannel;
    },
    get isCopyDisabled() {
      return isCopyDisabled;
    },
    get canCopySource() {
      return canCopySource;
    },
    get manualCopyHtml() {
      return failedCopyOutput?.html ?? "";
    },
    retryFailedCopy,
    dismissCopyErrors() {
      copyState = "idle";
      sourceCopyState = "idle";
      failedCopyOutput = undefined;
    },
    set copyState(value) {
      copyState = value;
    },
    get sourceCopyState() {
      return sourceCopyState;
    },
    set sourceCopyState(value) {
      sourceCopyState = value;
    },
    get isLinkPanelOpen() {
      return isLinkPanelOpen;
    },
    set isLinkPanelOpen(value) {
      isLinkPanelOpen = value;
    },
    get linkDraft() {
      return linkDraft;
    },
    set linkDraft(value) {
      linkDraft = value;
    },
    get linkError() {
      return linkError;
    },
    set linkError(value) {
      linkError = value;
    },
    get isMarkdownPanelOpen() {
      return isMarkdownPanelOpen;
    },
    set isMarkdownPanelOpen(value) {
      isMarkdownPanelOpen = value;
      if (!value) resetMarkdownImportState();
    },
    get markdownDraft() {
      return markdownDraft;
    },
    get aiCandidate() {
      return aiCandidate;
    },
    get aiCandidateBusy() {
      return aiCandidateBusy;
    },
    get aiCandidateError() {
      return aiCandidateError;
    },
    reviewAiCandidate,
    discardAiCandidate,
    stopLlmGeneration: llmRequest.stop,
    set markdownDraft(value) {
      markdownDraft = value;
    },
    get markdownReview() {
      return markdownReview;
    },
    get markdownApplying() {
      return markdownApplying;
    },
    get markdownImportError() {
      return markdownImportError;
    },
    get llmPromptCopyState() {
      return llmPromptCopyState;
    },
    set llmPromptCopyState(value) {
      llmPromptCopyState = value;
    },
    get isLlmPanelOpen() {
      return isLlmPanelOpen;
    },
    set isLlmPanelOpen(value) {
      isLlmPanelOpen = value;
    },
    get llmModelAuthor() {
      return llmModelAuthor;
    },
    get llmModelAuthors() {
      return llmModelAuthors;
    },
    get llmApiKey() {
      return llmApiKey;
    },
    set llmApiKey(value) {
      const changed = llmApiKey.trim() !== value.trim();
      llmApiKey = value;
      if (changed) llmModels.invalidateAuth();
    },
    get llmModel() {
      return llmModel;
    },
    set llmModel(value) {
      llmModel = value;
    },
    get llmUserPrompt() {
      return llmUserPrompt;
    },
    set llmUserPrompt(value) {
      llmUserPrompt = value;
    },
    get openRouterModels() {
      return openRouterModels;
    },
    get isOpenRouterTopWeeklyOnly() {
      return isOpenRouterTopWeeklyOnly;
    },
    get isLlmModelAutocompleteOpen() {
      return isLlmModelAutocompleteOpen;
    },
    get openRouterModelState() {
      return openRouterModelState;
    },
    get openRouterModelError() {
      return openRouterModelError;
    },
    get llmGenerationState() {
      return llmGenerationState;
    },
    get llmGenerationError() {
      return llmGenerationError;
    },
    get isStoragePanelOpen() {
      return isStoragePanelOpen;
    },
    set isStoragePanelOpen(value) {
      isStoragePanelOpen = value;
      storageLoadError = "";
    },
    get storageLoadError() {
      return storageLoadError;
    },
    get activeToolPanel() {
      return activeToolPanel;
    },
    set activeToolPanel(value) {
      activeToolPanel = value;
    },
    get blockLabelDraft() {
      return blockLabelDraft;
    },
    set blockLabelDraft(value) {
      blockLabelDraft = value;
    },
    get blockLabelTarget() {
      return blockLabelTarget;
    },
    set blockLabelTarget(value) {
      blockLabelTarget = value;
    },
    get tutorialBlockTarget() {
      return tutorialBlockTarget;
    },
    set tutorialBlockTarget(value) {
      tutorialBlockTarget = value;
    },
    get presetName() {
      return presetName;
    },
    set presetName(value) {
      presetName = value;
    },
    get presets() {
      return presets;
    },
    get presetState() {
      return presetState;
    },
    get draftHistory() {
      return draftHistory;
    },
    get draftHistoryState() {
      return draftHistoryState;
    },
    get renameTarget() {
      return renameTarget;
    },
    set renameTarget(value) {
      renameTarget = value;
    },
    get renameDraft() {
      return renameDraft;
    },
    set renameDraft(value) {
      renameDraft = value;
    },
    get calloutColorInput() {
      return calloutColorInput;
    },
    set calloutColorInput(value) {
      calloutColorInput = value;
    },
    get codeLineContextMenu() {
      return codeLineContextMenu;
    },
    set codeLineContextMenu(value) {
      codeLineContextMenu = value;
    },
    get codeLineContextMenuElement() {
      return codeLineContextMenuElement;
    },
    set codeLineContextMenuElement(value) {
      codeLineContextMenuElement = value;
    },
    get editorSignal() {
      return editorSignal;
    },
    set editorSignal(value) {
      editorSignal = value;
    },
    get canPersistDraft() {
      return canPersistDraft;
    },
    set canPersistDraft(value) {
      canPersistDraft = value;
    },
    get htmlSize() {
      return htmlSize;
    },
    get copyLabel() {
      return copyLabel;
    },
    get sourceCopyLabel() {
      return sourceCopyLabel;
    },
    get documentThemeLabel() {
      return documentThemeLabel;
    },
    get presetStateLabel() {
      return presetStateLabel;
    },
    get draftHistoryStateLabel() {
      return draftHistoryStateLabel;
    },
    get codeLineHighlightsInvalid() {
      return codeLineHighlightsInvalid;
    },
    get codeAdditionLinesInvalid() {
      return codeAdditionLinesInvalid;
    },
    get codeDeletionLinesInvalid() {
      return codeDeletionLinesInvalid;
    },
    get llmPromptCopyLabel() {
      return llmPromptCopyLabel;
    },
    get llmApiKeyPlaceholder() {
      return "sk-or-v1-...";
    },
    get activeLlmModelAutocompleteOptions() {
      return activeLlmModelAutocompleteOptions;
    },
    get llmGenerationStateLabel() {
      return llmGenerationStateLabel;
    },
    get isLlmGenerateDisabled() {
      return isLlmGenerateDisabled;
    },
    get openRouterModelStateLabel() {
      return openRouterModelStateLabel;
    },
    draftStorage,
    defaultDraftPreferences,
    saveBeforeAppUpdate,
    currentDraftPreferences,
    cloneSerializableValue,
    cloneDocumentContent,
    cloneDraftPreferences,
    replaceEditorDocument,
    isKnownBodySize,
    isKnownCodeSize,
    applyDraftPreferences,
    firstCodeBlockLanguage,
    presetDateLabel,
    countDocumentText,
    languageLabel,
    draftHistoryFingerprint,
    currentDraftHistoryFingerprint,
    draftHistorySummary,
    defaultDraftHistoryName,
    draftHistoryName,
    isRenaming,
    clearScheduledPreviewRender,
    clearScheduledDraftPersist,
    isLineRangeInputInvalid,
    closeTransientPanels,
    toggleMarkdownPanel,
    toggleStoragePanel,
    toggleLlmPanel,
    closeLlmPanel,
    markLlmInputChanged,
    setLlmModelAuthor,
    updateLlmModel,
    selectLlmModel,
    openLlmModelAutocomplete,
    closeLlmModelAutocomplete,
    closeLlmModelAutocompleteSoon,
    refreshOpenRouterModels,
    setOpenRouterTopWeeklyOnly,
    beginPresetRename,
    beginDraftHistoryRename,
    cancelRename,
    refreshPresetSnapshots,
    clearPresetState,
    refreshDraftHistorySnapshots,
    setDraftHistorySavedState,
    saveDraftHistorySnapshot,
    maybeSaveAutomaticDraftHistory,
    restoreDraftHistorySnapshot,
    get draftList() {
      return draftList;
    },
    get activeDraftId() {
      return activeDraftId;
    },
    get draftSwitching() {
      return draftSwitching;
    },
    openDraft,
    createNewDraft,
    setDraftArchived,
    saveDraftHistoryRename,
    deleteDraftHistory,
    resetMarkdownImportState,
    prepareMarkdownReview,
    applyMarkdownReview,
    clearMarkdownDraft,
    saveCurrentPreset,
    applyPreset,
    savePresetRename,
    deletePreset,
    exportOptions,
    setPreviewVisible,
    retryPreview,
    retryEditor,
    normalizeBlockLabel,
    normalizeEditableBlockValue,
    editableBlockLabelFallback,
    findEditableBlockLabelTargetFromResolvedPos,
    syncBlockLabelTarget,
    findEditableBlockLabelTarget,
    syncBlockLabelDraft,
    syncBlockLabelDraftFromPosition,
    findTutorialBlockTargetFromResolvedPos,
    syncTutorialBlockTarget,
    syncTutorialBlockTargetFromPosition,
    selectedCalloutFromResolvedPos,
    syncCalloutColorDraft,
    syncCalloutColorDraftFromPosition,
    refreshEditorState,
    isActive,
    canUndo,
    canRedo,
    runHistoryCommand: editorCommands.runHistoryCommand,
    isCalloutActive,
    runEditorCommand,
    blockLabelPlaceholder,
    applyBlockLabel,
    applyBlockLabelOnEnter,
    applyCodeBlock,
    applyCodeFilename,
    applyCodeLineHighlights,
    applyCodeAdditionLines,
    applyCodeDeletionLines,
    syncCodeLineMarkerDrafts,
    lineSetFromRange,
    compactLineSet,
    removeLines,
    normalizeCodeLineMarkers,
    toggleLinesInRange,
    isCodeLineRangeActive,
    codeLineMarkerLabel,
    closestCodePre,
    closestEditableBlockLabelElement,
    closestEditableLinkElement,
    codeFilenameBarHeight,
    isCodeFilenameBarEvent,
    codeBlockAtPosition,
    codeBlockFromPre,
    clickedCodeLine,
    selectedCodeLineRange,
    focusCodeFilenameInput,
    focusBlockLabelInput,
    focusLinkInput,
    isEditableHrefNodeName,
    hrefFromAttributes,
    editableHrefNodeTargetFromResolvedPos,
    linkMarkHrefAtPosition,
    editableLinkHrefFromElement,
    editableHrefNodeTargetFromElement,
    openCodeFilenameEditorFromEvent,
    openEditableLinkFromEvent,
    openBlockLabelEditorFromEvent,
    openCodeLineContextMenu,
    closeCodeLineContextMenu,
    codeLineContextMenuActive,
    toggleCodeLineMarker,
    applyCallout,
    applySelectedCallout,
    updateActiveCalloutColor,
    applyCalloutPresetColor,
    calloutSwatchColor,
    updateCalloutPickerColor,
    openCalloutColorPicker,
    selectedText,
    applyLinkBox,
    applySectionHeading,
    applyQuote,
    updateActiveQuoteStyle,
    applyCtaButton,
    applyCtaGroup,
    updateActiveCtaGroupLayout,
    applyReferenceList,
    applySummaryBox,
    applyHeroBlock,
    applyTutorialBlock,
    applyComparisonBlock,
    setLink,
    unsetLink,
    toggleLinkPanel,
    setTextColor,
    setFontSize,
    setFontFamily,
    resetDraft,
    applyExampleTemplate,
    writingTemplates,
    applyWritingTemplate,
    copyPreview,
    copySourceHtml,
    copyPreviewPng,
    captureSelectedBlocks,
    renderSelectedBlocks(
      source: NonNullable<ReturnType<typeof captureSelectedBlocks>>,
      signal: AbortSignal,
    ) {
      return exportSession.renderSnapshot(source.snapshot, source.options, signal);
    },
    runSelectionCopy(task: () => Promise<void>) {
      return copyTasks.run("selection", task);
    },
    runPngDownload(task: () => Promise<void>) {
      return copyTasks.run("png-download", task);
    },
    copyLlmAuthoringGuide,
    generateMarkdownWithLlm,
    toggleToolPanel,
    get bodyFontFamily() {
      return bodyFontFamily;
    },
    set bodyFontFamily(value) {
      changeDocumentPreferences({ bodyFontFamily: value });
    },
    get selectionFontFamily() {
      return selectionFontFamily;
    },
    defaultBodyFontSize,
    defaultCodeFontSize,
    bodySizes,
    codeSizes,
    emptyDocument,
    draftHistoryAutoIntervalMs,
    previewRenderDebounceMs,
    draftPersistDebounceMs,
    documentThemes,
    editorThemeColorSafety,
    get swatches() {
      return readableTextSwatches;
    },
    calloutColorOptions,
    codeLineMarkers,
    lineRangeHelp,
    get previewRenderTimer() {
      return previewRenderer.previewRenderTimer;
    },
    get renderTurn() {
      return previewRenderer.renderTurn;
    },
    onDestroy,
    onMount,
    tick,
    NodeSelection,
    TextSelection,
    defaultProseFontFamily,
    sanitizeReadableTextColor,
    defaultDcExportStructure,
    sampleDocument,
    defaultLanguage,
    defaultTheme,
    isSupportedLanguage,
    supportedLanguageGroups,
    supportedLanguages,
    supportedThemes,
    calloutKindFromNodeName,
    calloutNodeNameByKind,
    defaultCalloutLabel,
    calloutNodeNames,
    defaultCalloutToneColor,
    defaultCalloutToneColors,
    normalizeCalloutToneColor,
    maxDraftHistoryCount,
    readDraftSnapshot,
    ctaGroupLayoutOptions,
    normalizeCtaGroupLayout,
    normalizeEditableLinkHref,
    llmAuthoringPrompt,
    codeLineRangeContains,
    codeLineRangeLabel,
    selectedCodeLineRangeFromOffsets,
    normalizeQuoteStyle,
    quoteStyleOptions,
    defaultSummaryBoxLabel,
    normalizeTutorialStepNumber,
    normalizeCodeFilename,
    maxHighlightLineNumber,
    normalizeHighlightLines,
    createPresetSnapshot,
    deletePresetSnapshot,
    readPresetSnapshots,
    renamePresetSnapshot,
    writePresetSnapshots,
  };
}

export type WorkspaceState = ReturnType<typeof createWorkspaceState>;
