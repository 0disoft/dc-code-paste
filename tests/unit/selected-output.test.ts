import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { AllSelection, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { selectedTopLevelBlockRange } from "#lib/editor/block-selection.ts";
import { planPngParts } from "#lib/dc/preview-png.ts";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "text*", group: "block" },
    quote: { content: "paragraph+", group: "block" },
    text: {},
  },
});
const paragraph = (text: string) => schema.node("paragraph", null, schema.text(text));

describe("selected block range", () => {
  it("includes the enclosing block and respects reverse, node, and whole-document selections", () => {
    const first = paragraph("first");
    const quote = schema.node("quote", null, paragraph("inside"));
    const doc = schema.node("doc", null, [first, quote, paragraph("last")]);
    const insideQuote = first.nodeSize + 3;
    expect(selectedTopLevelBlockRange(TextSelection.create(doc, insideQuote))).toEqual({
      start: 1,
      end: 2,
    });
    expect(selectedTopLevelBlockRange(TextSelection.create(doc, insideQuote, 2))).toEqual({
      start: 0,
      end: 2,
    });
    expect(selectedTopLevelBlockRange(NodeSelection.create(doc, first.nodeSize))).toEqual({
      start: 1,
      end: 2,
    });
    const lastBlockStart = first.nodeSize + quote.nodeSize + 1;
    expect(
      selectedTopLevelBlockRange(TextSelection.create(doc, insideQuote, lastBlockStart)),
    ).toEqual({
      start: 1,
      end: 2,
    });
    expect(selectedTopLevelBlockRange(new AllSelection(doc))).toEqual({ start: 0, end: 3 });
  });
});

describe("PNG page planning", () => {
  it("keeps normal pages at full resolution and isolates a block that needs scaling", () => {
    const parts = planPngParts(960, [1500, 1700, 7000, 300], 36);
    expect(parts.map(({ start, end }) => [start, end])).toEqual([
      [0, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(parts[0]?.pixels).toEqual({ width: 1920, height: 6472 });
    expect(parts[1]?.pixels?.width).toBeLessThan(1920);
    for (const { pixels } of parts) {
      expect(pixels!.width * pixels!.height).toBeLessThanOrEqual(16_000_000);
      expect(pixels!.height).toBeLessThanOrEqual(16_384);
    }
  });

  it("marks an indivisible block above the hard limit without hiding neighboring pages", () => {
    expect(planPngParts(390, [150, 50_000, 90], 36)).toEqual([
      { start: 0, end: 1, pixels: { width: 780, height: 372 } },
      { start: 1, end: 2, pixels: undefined },
      { start: 2, end: 3, pixels: { width: 780, height: 252 } },
    ]);
  });
});
