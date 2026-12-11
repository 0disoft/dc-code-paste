import { tick } from "svelte";

export type WorkspaceView = "editor" | "preview";

type WorkspaceViewOptions = {
  setPreviewVisible: (visible: boolean) => void;
  captureCanvasPosition: () => () => void;
  restoreCanvas: (restore?: () => void) => void;
  closeRails: () => void;
  closePanels: () => void;
  focusReading: () => void;
};

export function createWorkspaceView({
  setPreviewVisible,
  captureCanvasPosition,
  restoreCanvas,
  closeRails,
  closePanels,
  focusReading,
}: WorkspaceViewOptions) {
  let active = $state<WorkspaceView>("editor");
  let focused = $state(false);
  let reading = $state(false);
  let readingOpened = $state(false);
  let readingNotesRequest = $state(0);
  let readingReturn: (() => void) | undefined;

  function leaveReading() {
    reading = false;
    readingReturn = undefined;
  }

  function select(view: WorkspaceView) {
    leaveReading();
    active = view;
    setPreviewVisible(view === "preview");
  }

  return {
    get active() {
      return active;
    },
    get focused() {
      return focused;
    },
    get reading() {
      return reading;
    },
    get readingOpened() {
      return readingOpened;
    },
    get readingNotesRequest() {
      return readingNotesRequest;
    },
    select,
    leaveReading,
    async startReading(showNotes: boolean) {
      if (!reading) readingReturn = captureCanvasPosition();
      if (showNotes) readingNotesRequest += 1;
      readingOpened = true;
      reading = true;
      closeRails();
      closePanels();
      await tick();
      if (reading) focusReading();
    },
    async endReading() {
      if (!reading) return;
      const restore = readingReturn;
      leaveReading();
      await tick();
      if (!reading) restoreCanvas(restore);
    },
    async toggleFocus() {
      const restore = reading ? undefined : captureCanvasPosition();
      const next = !focused;
      focused = next;
      closeRails();
      if (!restore) return;
      if (next) closePanels();
      await tick();
      if (!reading && focused === next) restoreCanvas(restore);
    },
    resetForDraft() {
      select("editor");
      readingOpened = false;
      readingNotesRequest = 0;
    },
  };
}
