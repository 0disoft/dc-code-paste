import type { Editor, EditorEvents, EditorOptions, JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";

export type EditorMountState = "loading" | "ready" | "error";

type EditorMountOptions = {
  mount: () => Promise<void>;
  isReady: () => boolean;
  setState: (state: EditorMountState) => void;
  onFailure: () => void;
};

export function createEditorMountController({
  mount,
  isReady,
  setState,
  onFailure,
}: EditorMountOptions) {
  let disposed = false;
  let inFlight = false;
  let ready = false;

  async function attempt() {
    if (disposed || inFlight || ready) return;
    inFlight = true;
    setState("loading");
    try {
      await mount();
      if (disposed) return;
      if (!isReady()) throw new Error("Editor did not mount.");
      ready = true;
      setState("ready");
    } catch {
      if (!disposed) {
        onFailure();
        setState("error");
      }
    } finally {
      inFlight = false;
    }
  }

  return {
    attempt,
    dispose() {
      disposed = true;
    },
    get isDisposed() {
      return disposed;
    },
  };
}

type ArticleEditorMountOptions = {
  getHost: () => HTMLElement | undefined;
  beginDocumentLoad: () => (schema: Schema, isInactive: () => boolean) => Promise<JSONContent>;
  editorProps: EditorOptions["editorProps"];
  onCreated: (editor: Editor) => void;
  onDocumentChange: (editor: Editor) => void;
  onSelectionChange: (editor: Editor) => void;
  onTransaction: (event: EditorEvents["transaction"]) => void;
  setState: (state: EditorMountState) => void;
  onFailure: () => void;
};

export function createArticleEditorMount({
  getHost,
  beginDocumentLoad,
  editorProps,
  onCreated,
  onDocumentChange,
  onSelectionChange,
  onTransaction,
  setState,
  onFailure,
}: ArticleEditorMountOptions) {
  let instance: Editor | undefined;
  let created = false;
  let cancelCreation: (() => void) | undefined;

  const controller = createEditorMountController({
    async mount() {
      const mountStarted = performance.now();
      const host = getHost();
      if (!host) throw new Error("Editor host is unavailable.");
      const isInactive = () => controller.isDisposed || getHost() !== host;
      // The repository can open while Tiptap and its schema are still loading.
      const restoreDocument = beginDocumentLoad();
      const [{ Editor, getSchema }, { createEditorExtensions }] = await Promise.all([
        import("@tiptap/core"),
        import("#lib/editor/extensions.ts"),
      ]);
      if (isInactive()) return;

      const extensions = createEditorExtensions();
      const restoreStarted = performance.now();
      const content = await restoreDocument(getSchema(extensions), isInactive);
      if (isInactive()) return;
      performance.measure("dc-code-paste:draft-restore", { start: restoreStarted });

      const createStarted = performance.now();
      try {
        await new Promise<void>((resolve, reject) => {
          cancelCreation = resolve;
          // The DOM is already present when Tiptap emits create asynchronously.
          instance = new Editor({
            element: host,
            extensions,
            content,
            editorProps,
            onCreate: ({ editor }) => {
              try {
                if (!isInactive()) {
                  onCreated(editor);
                  performance.measure("dc-code-paste:editor-create", { start: createStarted });
                  performance.measure("dc-code-paste:editor-ready", { start: mountStarted });
                  created = true;
                }
                resolve();
              } catch (error) {
                reject(error);
              }
            },
            onUpdate: ({ editor }) => onDocumentChange(editor),
            onSelectionUpdate: ({ editor }) => onSelectionChange(editor),
            onTransaction,
          });
        });
      } finally {
        cancelCreation = undefined;
      }
    },
    isReady: () => Boolean(created && instance && !instance.isDestroyed),
    setState,
    onFailure() {
      instance?.destroy();
      instance = undefined;
      onFailure();
    },
  });

  return {
    attempt: controller.attempt,
    dispose() {
      controller.dispose();
      cancelCreation?.();
      instance?.destroy();
      instance = undefined;
    },
  };
}
