import { Schema } from "prosemirror-model";
import { expect, it, vi } from "vitest";

import { createEditorDocumentReader } from "#lib/editor/document-snapshot.ts";

const schema = new Schema({
  nodes: {
    doc: { content: "block+", attrs: { privateNote: { default: null } } },
    heading: { group: "block", content: "text*" },
    paragraph: { group: "block", content: "text*" },
    blockquote: { group: "block", content: "block+" },
    text: {},
  },
  marks: { link: { attrs: { href: {} } } },
});

it("projects document revisions lazily and shares JSON for unchanged subtrees", () => {
  const text = schema.text("shared", [schema.mark("link", { href: "https://example.com" })]);
  const untouched = schema.node("blockquote", null, schema.node("heading", null, text));
  const before = schema.node("doc", { privateNote: "keep" }, [
    schema.node("paragraph", null, schema.text("old")),
    untouched,
  ]);
  const after = schema.node("doc", before.attrs, [
    schema.node("paragraph", null, schema.text("new text")),
    untouched,
  ]);
  const pmJson = [JSON.stringify(before.toJSON()), JSON.stringify(after.toJSON())];
  const serializeText = vi.spyOn(text, "toJSON");
  const read = createEditorDocumentReader();
  const previous = read(before);
  const current = read(after);
  expect(current.summary()).toEqual({ characters: 14, heading: "shared", paragraph: "new text" });
  expect(current.isEmpty).toBe(false);
  expect(serializeText).not.toHaveBeenCalled();

  const oldJson = previous.toJSON();
  const newJson = current.toJSON();
  expect(JSON.stringify(oldJson)).toBe(pmJson[0]);
  expect(JSON.stringify(newJson)).toBe(pmJson[1]);
  expect(newJson.content?.[1]).toBe(oldJson.content?.[1]);
  expect(current.toJSON()).toBe(newJson);
  expect(serializeText).toHaveBeenCalledOnce();
});
