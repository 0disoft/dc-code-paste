import type { JSONContent } from "@tiptap/core";
import {
  createDraftSnapshot,
  normalizeDraftSnapshot,
  type DraftPreferences,
} from "./draft-storage";

export const presetStorageKey = "dc-code-paste:presets:v1";
export const maxPresetCount = 30;

export type PresetSnapshot = {
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  document: JSONContent;
  preferences: DraftPreferences;
};

type PresetStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePresetName(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized ? normalized.slice(0, 60) : "새 프리셋";
}

function createPresetId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function normalizePresetSnapshot(value: unknown): PresetSnapshot | undefined {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return undefined;
  }

  const draft = normalizeDraftSnapshot({
    version: 1,
    updatedAt: value.updatedAt,
    document: value.document,
    preferences: value.preferences,
  });

  if (!draft) {
    return undefined;
  }

  return {
    version: 1,
    id: value.id,
    name: normalizePresetName(value.name),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    document: draft.document,
    preferences: draft.preferences,
  };
}

export function createPresetSnapshot(
  name: string,
  document: JSONContent,
  preferences: DraftPreferences,
): PresetSnapshot {
  const draft = createDraftSnapshot(document, preferences);

  return {
    version: 1,
    id: createPresetId(),
    name: normalizePresetName(name),
    createdAt: draft.updatedAt,
    updatedAt: draft.updatedAt,
    document: draft.document,
    preferences: draft.preferences,
  };
}

function decodePresetSnapshots(value: string, strict = false): PresetSnapshot[] | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }

  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.presets)) {
    return undefined;
  }

  const presets = parsed.presets
    .map(normalizePresetSnapshot)
    .filter((preset): preset is PresetSnapshot => Boolean(preset))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  if (
    strict &&
    (presets.length !== parsed.presets.length ||
      new Set(presets.map(({ id }) => id)).size !== presets.length)
  )
    return undefined;
  return presets;
}

export function parsePresetSnapshots(value: string): PresetSnapshot[] {
  return decodePresetSnapshots(value) ?? [];
}

export function readPresetSnapshotsForUpdate(
  storage: PresetStorage,
  strict = false,
): PresetSnapshot[] | undefined {
  try {
    const stored = storage.getItem(presetStorageKey);
    return stored === null ? [] : decodePresetSnapshots(stored, strict);
  } catch {
    return undefined;
  }
}

export function readPresetSnapshots(storage: PresetStorage): PresetSnapshot[] {
  return readPresetSnapshotsForUpdate(storage) ?? [];
}

export function writePresetSnapshots(
  storage: PresetStorage,
  presets: readonly PresetSnapshot[],
): boolean {
  try {
    // Keep legacy over-limit collections editable without admitting new entries.
    if (presets.length > maxPresetCount) {
      const current = readPresetSnapshotsForUpdate(storage);
      if (!current) return false;
      const currentIds = new Set(current.map((preset) => preset.id));
      if (presets.some((preset) => !currentIds.has(preset.id))) return false;
    }
    const raw = JSON.stringify({ version: 1, presets });
    if (parsePresetSnapshots(raw).length !== presets.length) return false;
    storage.setItem(presetStorageKey, raw);
    return true;
  } catch {
    return false;
  }
}

export function renamePresetSnapshot(
  storage: PresetStorage,
  id: string,
  name: string,
): { snapshots: PresetSnapshot[]; saved: boolean } {
  const current = readPresetSnapshotsForUpdate(storage);
  if (!current) return { snapshots: [], saved: false };
  const nextName = normalizePresetName(name);
  const nextPresets = current.map((preset) =>
    preset.id === id ? { ...preset, name: nextName } : preset,
  );

  return writePresetSnapshots(storage, nextPresets)
    ? { snapshots: nextPresets, saved: true }
    : { snapshots: current, saved: false };
}

export function deletePresetSnapshot(
  storage: PresetStorage,
  id: string,
): { snapshots: PresetSnapshot[]; saved: boolean } {
  const current = readPresetSnapshotsForUpdate(storage);
  if (!current) return { snapshots: [], saved: false };
  const nextPresets = current.filter((preset) => preset.id !== id);
  return writePresetSnapshots(storage, nextPresets)
    ? { snapshots: nextPresets, saved: true }
    : { snapshots: current, saved: false };
}

export function clearPresetSnapshots(storage: PresetStorage): boolean {
  try {
    storage.removeItem(presetStorageKey);
    return true;
  } catch {
    return false;
  }
}
