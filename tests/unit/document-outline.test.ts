import { getSchema, type Editor } from "@tiptap/core";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { expect, it, vi } from "vitest";
import { createEditorExtensions } from "../../src/lib/editor/extensions";
import {
  documentOutline,
  activeOutlineIndex,
  navigateToBlock,
} from "../../src/lib/editor/document-outline";

it("keeps the full block text searchable beyond the visible two-line excerpt", () => {
  const schema = getSchema(createEditorExtensions());
  const text = `${"긴 본문 ".repeat(30)}끝부분 검색어`;
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });
  expect(documentOutline(doc)[0]?.text).toContain("끝부분 검색어");
});

it("reuses unchanged block text while recalculating positions after an edit", () => {
  const schema = getSchema(createEditorExtensions());
  const paragraph = (text: string) => schema.node("paragraph", null, schema.text(text));
  const retained = paragraph("뒤  문단");
  const readRetained = vi.spyOn(retained, "textBetween");
  const previous = schema.node("doc", null, [paragraph("앞"), retained]);
  const replacement = paragraph("새 검색어가 있는 긴 앞 문단");
  const edited = previous.copy(previous.content.replaceChild(0, replacement));

  expect(documentOutline(previous)[1]).toMatchObject({ text: "뒤 문단" });
  expect(documentOutline(edited)).toEqual([
    { index: 0, position: 0, label: "문단", text: "새 검색어가 있는 긴 앞 문단" },
    { index: 1, position: replacement.nodeSize, label: "문단", text: "뒤 문단" },
  ]);
  expect(readRetained).toHaveBeenCalledOnce();
});

it("keeps nested blocks as one entry and navigates without changing content", () => {
  const schema = getSchema(createEditorExtensions());
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "앞 문단" }] },
      {
        type: "summaryBox",
        attrs: { tone: "green" },
        content: [{ type: "summaryItem", content: [{ type: "text", text: "찾을 요약" }] }],
      },
      { type: "horizontalRule" },
    ],
  });
  let state = EditorState.create({ doc });
  let selectionWhenFocused = -1;
  const editor = {
    get state() {
      return state;
    },
    view: {
      dispatch(tr: Transaction) {
        state = state.apply(tr);
      },
      focus() {
        selectionWhenFocused = state.selection.$from.index(0);
      },
    },
  } as unknown as Editor;
  expect(documentOutline(doc)).toEqual([
    { index: 0, position: 0, label: "문단", text: "앞 문단" },
    { index: 1, position: doc.child(0).nodeSize, label: "요약 블록", text: "찾을 요약" },
    {
      index: 2,
      position: doc.child(0).nodeSize + doc.child(1).nodeSize,
      label: "구분선",
      text: "구분선",
    },
  ]);
  expect(navigateToBlock(editor, 1)).toBe(true);
  expect(selectionWhenFocused).toBe(0);
  expect(state.selection).toBeInstanceOf(TextSelection);
  expect(activeOutlineIndex(editor)).toBe(1);
  expect(state.doc.eq(doc)).toBe(true);
  expect(navigateToBlock(editor, 2)).toBe(true);
  expect(activeOutlineIndex(editor)).toBe(2);
  expect(navigateToBlock(editor, 3)).toBe(false);
  expect(navigateToBlock(editor, -1)).toBe(false);
});
