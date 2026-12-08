import { afterEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/core";
import {
  createDcExportSession,
  exportDocumentToDcHtml,
  type DcExportOptions,
} from "#lib/dc/export-document.ts";
import { createBlockRenderCache } from "#lib/dc/export/block-cache.ts";
import { snapshotJson } from "#lib/editor/document-snapshot.ts";
import * as writingMetadata from "#lib/editor/relation-free-document.ts";

const options: DcExportOptions = {
  theme: "github-dark",
  bodyFontFamily: "Pretendard",
  bodyFontSize: "17px",
  codeFontSize: "15px",
  showLineNumbers: false,
};

function document(first: string, second: string): JSONContent {
  return {
    type: "doc",
    content: [first, second].map((value) => ({
      type: "paragraph",
      content: [{ type: "text", text: value }],
    })),
  };
}

describe("workspace export session", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reflects changed content and styles while sharing a bounded cache", async () => {
    const session = createDcExportSession();
    const first = await session.exportDocument(document("old", "same"), options);
    expect(first).toContain("old");
    expect(first).toContain("same");

    const latest = await session.exportDocument(document("new", "same"), options);
    expect(latest).toContain("new");
    expect(latest).not.toContain("old");

    const themed = await session.exportDocument(document("new", "same"), {
      ...options,
      documentTheme: "darkEditorial",
    });
    expect(themed).not.toBe(latest);
    session.dispose();
    await expect(session.exportDocument(document("new", "same"), options)).rejects.toThrow(
      "Export session was disposed.",
    );
  });

  it("reuses successful blocks, retries failures, and bounds retained bytes", async () => {
    const cache = createBlockRenderCache();
    const produce = vi.fn<() => Promise<string>>().mockResolvedValue("<p>one</p>");
    expect(await cache.render("one", produce)).toBe("<p>one</p>");
    expect(await cache.render("one", produce)).toBe("<p>one</p>");
    expect(produce).toHaveBeenCalledOnce();

    const retry = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("render failed"))
      .mockResolvedValueOnce("<p>recovered</p>");
    await expect(cache.render("retry", retry)).rejects.toThrow("render failed");
    expect(await cache.render("retry", retry)).toBe("<p>recovered</p>");
    expect(retry).toHaveBeenCalledTimes(2);

    for (let index = 0; index < 120; index += 1) {
      await cache.render(`block-${index}`, async () => "x".repeat(40_000));
    }
    expect(cache.usage.bytes).toBeLessThanOrEqual(cache.usage.maxBytes);
    expect(cache.usage.entries).toBeLessThanOrEqual(100);
    cache.dispose();
    expect(cache.usage.bytes).toBe(0);
  });

  it("reuses unchanged blocks in a 300-block snapshot and invalidates them for export options", async () => {
    const session = createDcExportSession();
    const before = {
      type: "doc",
      attrs: { writingPurpose: "private purpose" },
      content: Array.from({ length: 300 }, (_, index) => ({
        type: "paragraph",
        attrs: { thoughtFragmentAnchors: ["private fragment"] },
        content: [
          {
            type: "text",
            text: "Shared ",
            marks: [{ type: "relationAnchor", attrs: { ids: ["private"] } }],
          },
          { type: "text", text: `paragraph ${index}` },
        ],
      })),
    };
    const after = {
      ...before,
      content: [document("changed", "unused").content![0], ...before.content.slice(1)],
    };
    const expected = await exportDocumentToDcHtml(after, options);
    const withFooter = { ...options, includeAttribution: true };
    const expectedWithFooter = await exportDocumentToDcHtml(after, withFooter);
    const themed = { ...options, documentTheme: "darkEditorial" } satisfies DcExportOptions;
    const expectedThemed = await exportDocumentToDcHtml(after, themed);
    const stripPrivateData = vi.spyOn(writingMetadata, "relationFreeDocument");

    await session.exportSnapshot(snapshotJson(before), options);
    expect(stripPrivateData).toHaveBeenCalledTimes(300);
    stripPrivateData.mockClear();
    const snapshot = snapshotJson(after);
    expect(await session.exportSnapshot(snapshot, options)).toBe(expected);
    expect(await session.exportSnapshot(snapshot, withFooter)).toBe(expectedWithFooter);
    expect(stripPrivateData).toHaveBeenCalledExactlyOnceWith(after.content[0]);
    stripPrivateData.mockClear();
    expect(await session.exportSnapshot(snapshot, themed)).toBe(expectedThemed);
    expect(stripPrivateData).toHaveBeenCalledTimes(300);
  });

  it("stops between batches when superseded and allows the next export to finish", async () => {
    const session = createDcExportSession();
    const controller = new AbortController();
    const before = {
      type: "doc",
      content: Array.from({ length: 300 }, (_, index) => document(`line ${index}`, "").content![0]),
    };
    const snapshot = snapshotJson(before);
    const strip = writingMetadata.relationFreeDocument;
    const visited = vi
      .spyOn(writingMetadata, "relationFreeDocument")
      .mockImplementationOnce((node) => {
        controller.abort();
        return strip(node);
      });
    await expect(
      session.exportSnapshot(snapshot, options, controller.signal),
    ).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(visited.mock.calls.length).toBeLessThan(before.content.length);
    expect(visited).not.toHaveBeenCalledWith(before.content.at(-1));
    expect(await session.exportSnapshot(snapshot, options)).toContain("line 299");
  });
});
