import type { Schema } from "@tiptap/pm/model";
import { downloadTextFile } from "#lib/dc/download-file.ts";
import type { DraftRepository } from "#lib/editor/draft-repository.ts";
import { readPresetSnapshotsForUpdate, writePresetSnapshots } from "#lib/editor/preset-storage.ts";
import {
  createWorkspaceBackup,
  planPresetRestore,
  readWorkspaceBackup,
  type BackupContents,
  type BackupSelection,
} from "#lib/editor/workspace-backup.ts";

type BackupOptions = {
  getRepository: () =>
    | Pick<DraftRepository, "readBackupDrafts" | "inspectBackup" | "restoreBackup">
    | undefined;
  getActiveDraftId: () => string | undefined;
  getSchema: () => Schema | undefined;
  getStorage: () => Storage | undefined;
  flushDraft: () => Promise<boolean>;
  onDraftsRestored: (id: string) => void;
  onPresetsRestored: () => void;
};

export function createWorkspaceBackupActions(options: BackupOptions) {
  function repositoryForRestore(drafts: BackupContents["drafts"]) {
    if (!drafts.length) return;
    const repository = options.getRepository();
    if (!repository) throw new Error("새 초안을 저장할 브라우저 저장소를 열지 못했습니다.");
    return repository;
  }

  async function exportWorkspaceBackup(selection: BackupSelection, signal: AbortSignal) {
    const repository = selection.drafts.length ? options.getRepository() : undefined;
    if (selection.drafts.length && !repository) throw new Error("초안 저장소를 열지 못했습니다.");
    const activeDraftId = options.getActiveDraftId();
    if (selection.drafts.some(({ id }) => id === activeDraftId) && !(await options.flushDraft()))
      throw new Error(
        "현재 글을 저장하지 못했습니다. 충돌을 해결하거나 이 글을 단일 초안 파일로 저장해 주세요.",
      );
    const drafts = repository ? await repository.readBackupDrafts(selection.drafts) : [];
    signal.throwIfAborted();
    const storage = options.getStorage();
    const availablePresets =
      selection.presetIds.length && storage ? readPresetSnapshotsForUpdate(storage, true) : [];
    const selected = new Set(selection.presetIds);
    const chosenPresets = availablePresets?.filter(({ id }) => selected.has(id));
    if (!chosenPresets || chosenPresets.length !== selected.size)
      throw new Error("선택한 프리셋이 바뀌었거나 읽을 수 없습니다. 목록을 다시 확인해 주세요.");
    const backup = createWorkspaceBackup({ drafts, presets: chosenPresets });
    downloadTextFile(backup.filename, backup.content, "application/json");
  }

  async function reviewWorkspaceBackup(file: File, signal: AbortSignal) {
    const schema = options.getSchema();
    if (!schema) throw new Error("편집기를 연 뒤 다시 시도해 주세요.");
    const contents = await readWorkspaceBackup(file, schema);
    signal.throwIfAborted();
    const repository = repositoryForRestore(contents.drafts);
    const draftDuplicates = repository
      ? (await repository.inspectBackup(contents.drafts)).duplicates
      : [];
    signal.throwIfAborted();
    const storage = options.getStorage();
    const existing = storage && readPresetSnapshotsForUpdate(storage, true);
    const presets = existing && planPresetRestore(contents.presets, existing);
    return {
      contents,
      draftDuplicates,
      presetDuplicates: presets ? presets.existingDuplicates : [],
      presetCapacity: presets ? presets.remaining : undefined,
    };
  }

  function preparePresetBackupRestore(selected: BackupContents["presets"]) {
    const storage = options.getStorage();
    const existing = storage && readPresetSnapshotsForUpdate(storage, true);
    if (!storage || !existing) throw new Error("프리셋 저장소를 읽지 못했습니다.");
    const plan = planPresetRestore(selected, existing);
    if (plan.additions.length > plan.remaining)
      throw new Error(
        `프리셋을 ${plan.remaining}개 더 저장할 수 있습니다. 복원할 프리셋을 줄여 주세요.`,
      );
    return { ...plan, storage, existing };
  }

  async function restoreWorkspaceBackup(contents: BackupContents) {
    const repository = repositoryForRestore(contents.drafts);
    if (contents.presets.length) preparePresetBackupRestore(contents.presets);
    const drafts = repository
      ? await repository.restoreBackup(contents.drafts)
      : { added: [], duplicates: [] };
    if (drafts.added.length) options.onDraftsRestored(drafts.added[0].id);

    let presetCount = 0;
    let presetDuplicates = 0;
    let presetError = "";
    if (contents.presets.length) {
      try {
        // The draft transaction can yield to another tab. Re-plan against the latest presets.
        const plan = preparePresetBackupRestore(contents.presets);
        if (
          plan.additions.length &&
          !writePresetSnapshots(plan.storage, [...plan.additions, ...plan.existing])
        )
          throw new Error(
            "프리셋을 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 시도해 주세요.",
          );
        presetCount = plan.additions.length;
        presetDuplicates = plan.duplicates.length;
        options.onPresetsRestored();
      } catch (error) {
        presetError = error instanceof Error ? error.message : "프리셋을 저장하지 못했습니다.";
      }
    }
    return {
      drafts: drafts.added.length,
      presets: presetCount,
      duplicates: drafts.duplicates.length + presetDuplicates,
      presetError,
    };
  }

  return { exportWorkspaceBackup, reviewWorkspaceBackup, restoreWorkspaceBackup };
}
