import type { Schema } from "@tiptap/pm/model";
import { maxDraftFileBytes } from "./draft-file.ts";
import {
  createSnapshotId,
  isManualDraftSnapshot,
  maxDraftHistoryCount,
  maxSavedDraftCount,
  normalizeDraftHistorySnapshot,
  normalizeDraftSnapshot,
  type DraftHistorySnapshot,
  type DraftSnapshot,
} from "./draft-storage.ts";
import { maxPresetCount, normalizePresetSnapshot, type PresetSnapshot } from "./preset-storage.ts";

const backupFormat = "dc-code-paste:workspace-backup";
export const maxWorkspaceBackupBytes = 32 * 1024 * 1024;
const maxBackupDrafts = 250;
const maxBackupHistories = 2500;
const encoder = new TextEncoder();

export type BackupDraft = {
  id: string;
  archived: boolean;
  snapshot: DraftSnapshot;
  history: DraftHistorySnapshot[];
};

export type BackupSelection = {
  drafts: { id: string; historyIds: string[] }[];
  presetIds: string[];
};

export type BackupContents = { drafts: BackupDraft[]; presets: PresetSnapshot[] };

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function uniqueIds(values: readonly { id: string }[]) {
  return new Set(values.map((item) => item.id)).size === values.length;
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 160;
}

function normalizeContents(value: unknown): BackupContents {
  const invalid = () => new Error("백업의 초안·기록·프리셋 형식이 올바르지 않습니다.");
  if (!object(value) || !Array.isArray(value.drafts) || !Array.isArray(value.presets))
    throw invalid();
  if (value.drafts.length > maxBackupDrafts || value.presets.length > maxPresetCount)
    throw new Error("한 백업에 초안 250개와 프리셋 30개까지 담을 수 있습니다.");

  let histories = 0;
  const drafts = value.drafts.map((entry: unknown): BackupDraft => {
    if (
      !object(entry) ||
      !validId(entry.id) ||
      typeof entry.archived !== "boolean" ||
      !Array.isArray(entry.history)
    )
      throw invalid();
    const snapshot = normalizeDraftSnapshot(entry.snapshot);
    if (!snapshot) throw invalid();
    histories += entry.history.length;
    if (histories > maxBackupHistories)
      throw new Error("한 백업에 초안 기록 2,500개까지 담을 수 있습니다.");
    const history = entry.history.map((item: unknown) => {
      const record = normalizeDraftHistorySnapshot(item);
      if (!record || !validId(record.id)) throw invalid();
      return record;
    });
    const ordinary = history.filter((record) => !record.recovery);
    const manual = ordinary.filter(isManualDraftSnapshot).length;
    if (manual > maxSavedDraftCount || ordinary.length - manual > maxDraftHistoryCount)
      throw new Error("한 초안에 복원할 보관·자동 기록 수가 저장 한도를 넘었습니다.");
    if (!uniqueIds(history)) throw new Error("한 초안에 같은 기록 ID가 여러 번 들어 있습니다.");
    return { id: entry.id, archived: entry.archived, snapshot, history };
  });
  const presets = value.presets.map((item: unknown) => {
    const preset = normalizePresetSnapshot(item);
    if (!preset || !validId(preset.id)) throw invalid();
    return preset;
  });
  if (!uniqueIds(drafts) || !uniqueIds(presets))
    throw new Error("파일에 같은 초안 또는 프리셋 ID가 여러 번 들어 있습니다.");
  if (!drafts.length && !presets.length) throw new Error("선택한 초안이나 프리셋이 없습니다.");
  return { drafts, presets };
}

export function createWorkspaceBackup(contents: BackupContents) {
  const content = JSON.stringify({
    format: backupFormat,
    version: 1,
    ...normalizeContents(contents),
  });
  if (encoder.encode(content).length > maxWorkspaceBackupBytes)
    throw new Error("백업이 32MB를 넘었습니다. 항목을 나눠 저장해 주세요.");
  return {
    content,
    filename: `dc-code-paste-backup-${new Date().toISOString().replaceAll(":", "-")}.json`,
  };
}

export async function readWorkspaceBackup(file: Pick<File, "size" | "text">, schema: Schema) {
  if (file.size > maxWorkspaceBackupBytes)
    throw new Error("32MB 이하의 백업 파일을 선택해 주세요.");
  let value: unknown;
  try {
    value = JSON.parse(await file.text());
  } catch {
    throw new Error("읽을 수 있는 dc-code-paste JSON 파일을 선택해 주세요.");
  }
  let contents: BackupContents;
  if (object(value) && value.format === backupFormat) {
    if (value.version !== 1) throw new Error("지원하지 않는 백업 버전입니다.");
    contents = normalizeContents(value);
  } else {
    const snapshot = normalizeDraftSnapshot(value);
    if (!snapshot || file.size > maxDraftFileBytes)
      throw new Error("올바른 작업 공간 백업 또는 8MB 이하의 단일 초안 파일을 선택해 주세요.");
    contents = {
      drafts: [{ id: "single-draft", archived: false, snapshot, history: [] }],
      presets: [],
    };
  }
  try {
    for (const record of contents.drafts.flatMap(({ snapshot, history }) => [snapshot, ...history]))
      schema.nodeFromJSON(record.document).check();
    for (const preset of contents.presets) schema.nodeFromJSON(preset.document).check();
  } catch {
    throw new Error("백업에 편집기에서 열 수 없는 문서가 들어 있습니다.");
  }
  return contents;
}

export function backupPresetSignature({ name, document, preferences }: PresetSnapshot) {
  return JSON.stringify([name, document, preferences]);
}

export function planPresetRestore(
  selected: readonly PresetSnapshot[],
  existing: readonly PresetSnapshot[],
) {
  const existingSignatures = new Set(existing.map(backupPresetSignature));
  const seen = new Set(existingSignatures);
  const ids = new Set(existing.map(({ id }) => id));
  const duplicates: string[] = [];
  const additions: PresetSnapshot[] = [];
  for (const item of selected) {
    const key = backupPresetSignature(item);
    if (seen.has(key)) {
      duplicates.push(item.id);
      continue;
    }
    const id = ids.has(item.id) ? createSnapshotId() : item.id;
    seen.add(key);
    ids.add(id);
    additions.push({ ...item, id });
  }
  return {
    duplicates,
    existingDuplicates: selected
      .filter((item) => existingSignatures.has(backupPresetSignature(item)))
      .map(({ id }) => id),
    additions,
    remaining: Math.max(0, maxPresetCount - existing.length),
  };
}
