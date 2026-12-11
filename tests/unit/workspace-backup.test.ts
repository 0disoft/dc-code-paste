import { getSchema } from "@tiptap/core";
import { expect, it } from "vitest";
import { createEditorExtensions } from "#lib/editor/extensions.ts";
import { createDraftFile } from "#lib/editor/draft-file.ts";
import {
  createDraftHistorySnapshot,
  createDraftSnapshot,
  type DraftPreferences,
} from "#lib/editor/draft-storage.ts";
import { createPresetSnapshot } from "#lib/editor/preset-storage.ts";
import {
  createWorkspaceBackup,
  maxWorkspaceBackupBytes,
  planPresetRestore,
  readWorkspaceBackup,
} from "#lib/editor/workspace-backup.ts";

const schema = getSchema(createEditorExtensions());
const preferences: DraftPreferences = {
  language: "cpp",
  theme: "github-light",
  bodyFontFamily: "sans-serif",
  bodyFontSize: "18px",
  selectionFontFamily: "sans-serif",
  selectionFontSize: "18px",
  codeFontSize: "16px",
  showLineNumbers: false,
  documentTheme: "cleanEditorial",
  structure: "dcTable",
};
const document = { type: "doc", content: [{ type: "paragraph" }] };
const file = (content: string) => ({ size: Buffer.byteLength(content), text: async () => content });

it("round-trips a workspace bundle with private working text, recovery records and presets", async () => {
  const snapshot = createDraftSnapshot(
    document,
    preferences,
    "\t아직 적용하지 않은 원고\n",
    "# 별도로 보관한 AI 후보",
  );
  const recovery = {
    ...createDraftHistorySnapshot(
      document,
      preferences,
      "충돌 원고",
      "manual",
      "충돌 당시 AI 후보",
    ),
    recovery: true as const,
    kind: "manual" as const,
  };
  const contents = {
    drafts: [{ id: "archived", archived: true, snapshot, history: [recovery] }],
    presets: [createPresetSnapshot("프리셋", document, preferences)],
  };
  const backup = createWorkspaceBackup(contents);
  expect(backup.filename).toMatch(/^dc-code-paste-backup-.*\.json$/);
  expect(await readWorkspaceBackup(file(backup.content), schema)).toEqual(contents);
});

it("reads the legacy single-draft format as one selectable draft", async () => {
  const legacy = createDraftFile(document, preferences, "# 원고");
  const input: unknown = JSON.parse(legacy.content);
  expect(await readWorkspaceBackup(file(legacy.content), schema)).toEqual({
    drafts: [{ id: "single-draft", archived: false, snapshot: input, history: [] }],
    presets: [],
  });
});

it("rejects mixed valid and invalid documents, duplicate IDs and future versions before restore", async () => {
  const draft = {
    id: "valid",
    archived: false,
    snapshot: createDraftSnapshot(document, preferences),
    history: [],
  };
  const valid = createWorkspaceBackup({ drafts: [draft], presets: [] });
  expect(() => createWorkspaceBackup({ drafts: [draft, draft], presets: [] })).toThrow("같은 초안");
  await expect(
    readWorkspaceBackup(file(valid.content.replace('"version":1', '"version":2')), schema),
  ).rejects.toThrow("백업 버전");
  const invalid = {
    ...draft,
    id: "invalid",
    snapshot: createDraftSnapshot(
      { type: "doc", content: [{ type: "text", text: "invalid" }] },
      preferences,
    ),
  };
  await expect(
    readWorkspaceBackup(
      file(createWorkspaceBackup({ drafts: [draft, invalid], presets: [] }).content),
      schema,
    ),
  ).rejects.toThrow("열 수 없는 문서");
  await expect(
    readWorkspaceBackup(
      {
        size: maxWorkspaceBackupBytes + 1,
        text: async () => {
          throw new Error("read");
        },
      },
      schema,
    ),
  ).rejects.toThrow("32MB");
});

it("skips identical presets and allocates a new ID for different data with a matching ID", () => {
  const existing = createPresetSnapshot("기존 프리셋", document, preferences);
  const identical = { ...existing, id: "another-id" };
  const changed = { ...existing, preferences: { ...preferences, showLineNumbers: true } };
  const plan = planPresetRestore([identical, changed], [existing]);
  expect(plan.duplicates).toEqual(["another-id"]);
  expect(plan.remaining).toBe(29);
  expect(plan.additions).toHaveLength(1);
  expect(plan.additions[0].id).not.toBe(existing.id);
  expect(plan.additions[0].preferences.showLineNumbers).toBe(true);
});
