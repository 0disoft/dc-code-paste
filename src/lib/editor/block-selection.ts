import type { Node } from "@tiptap/pm/model";
import { NodeSelection, Selection } from "@tiptap/pm/state";

/** Put the caret inside text blocks; keep leaf blocks selected as a whole. */
export function selectionAtBlockStart(doc: Node, position: number) {
  const node = doc.nodeAt(position);
  if (node?.isLeaf && NodeSelection.isSelectable(node)) return NodeSelection.create(doc, position);
  const inside = node && !node.isLeaf ? position + 1 : position;
  return Selection.near(doc.resolve(Math.min(inside, doc.content.size)));
}

/** The range uses top-level block indices and excludes an untouched next block. */
export function selectedTopLevelBlockRange(selection: Selection) {
  const { $from, $to } = selection;
  const start = $from.index(0);
  const endsInsideBlock = $to.depth > 0 && $to.pos > $to.start(1);
  const end = selection.empty ? start + 1 : $to.index(0) + Number(endsInsideBlock);
  if (start >= $from.doc.childCount || start >= end) return;
  return { start, end };
}
