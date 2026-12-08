import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "prosemirror-model";

type DocumentSummary = { characters: number; heading: string; paragraph: string };

export type DocumentSnapshot = {
  toJSON(): JSONContent;
  summary(): DocumentSummary;
  isEmpty: boolean;
};

function summarizeNode<T>(
  type: string | undefined,
  text: string | undefined,
  children: Iterable<T>,
  readText: (child: T) => string | undefined,
  summarize: (child: T) => DocumentSummary,
): DocumentSummary {
  let characters = text?.length ?? 0;
  let heading = "";
  let paragraph = "";
  let inlineText = "";
  const hasTitleText = type === "heading" || type === "paragraph";
  for (const child of children) {
    const summary = summarize(child);
    characters += summary.characters;
    heading ||= summary.heading;
    paragraph ||= summary.paragraph;
    if (hasTitleText) inlineText += readText(child) ?? "";
  }
  return {
    characters,
    heading: type === "heading" ? inlineText.trim() : heading,
    paragraph: type === "paragraph" ? inlineText.trim() : paragraph,
  };
}

export function snapshotJson(document: JSONContent): DocumentSnapshot {
  function summarize(node: JSONContent): DocumentSummary {
    return summarizeNode(
      node.type,
      node.text,
      node.content ?? [],
      (child) => child.text,
      summarize,
    );
  }

  const blocks = document.content ?? [];
  const first = blocks[0];
  let summary: DocumentSummary | undefined;
  return {
    toJSON: () => document,
    summary: () => (summary ??= summarize(document)),
    isEmpty:
      !first || (blocks.length === 1 && first.type === "paragraph" && !first.content?.length),
  };
}

/** Persistent ProseMirror nodes carry their projections across document revisions. */
export function createEditorDocumentReader() {
  const jsonByNode = new WeakMap<ProseMirrorNode, JSONContent>();
  const summaryByNode = new WeakMap<ProseMirrorNode, DocumentSummary>();

  function toJSON(node: ProseMirrorNode): JSONContent {
    const previous = jsonByNode.get(node);
    if (previous) return previous;
    // Leaves can use ProseMirror's serialization directly, including text and marks.
    const json = node.childCount ? ({ type: node.type.name } as JSONContent) : node.toJSON();
    if (node.childCount) {
      if (Object.keys(node.attrs).length) json.attrs = node.attrs;
      json.content = node.content.content.map(toJSON);
      if (node.marks.length) json.marks = node.marks.map((mark) => mark.toJSON());
    }
    jsonByNode.set(node, json);
    return json;
  }

  function summarize(node: ProseMirrorNode): DocumentSummary {
    const previous = summaryByNode.get(node);
    if (previous) return previous;
    const summary = summarizeNode(
      node.type.name,
      node.text,
      node.content.content,
      (child) => child.text,
      summarize,
    );
    summaryByNode.set(node, summary);
    return summary;
  }

  return (document: ProseMirrorNode): DocumentSnapshot => ({
    toJSON: () => toJSON(document),
    summary: () => summarize(document),
    isEmpty:
      !document.firstChild ||
      (document.childCount === 1 &&
        document.firstChild.type.name === "paragraph" &&
        !document.firstChild.childCount),
  });
}
