import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleDocument } from "#lib/editor/sample-document.ts";
import type { DraftPreferences } from "#lib/editor/draft-storage.ts";
import { createPresetController } from "#lib/state/preset-controller.ts";
import {
  maxPresetCount,
  presetStorageKey,
  type PresetSnapshot,
} from "#lib/editor/preset-storage.ts";

const preferences: DraftPreferences = {
  language: "cpp",
  theme: "catppuccin-mocha",
  bodyFontFamily: "Malgun Gothic, sans-serif",
  bodyFontSize: "18px",
  selectionFontFamily: "Malgun Gothic, sans-serif",
  selectionFontSize: "18px",
  codeFontSize: "16px",
  showLineNumbers: true,
  documentTheme: "darkEditorial",
  structure: "dcTable",
};

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() {
    return this.values.size;
  }
  clear() {
    this.values.clear();
  }
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

describe("preset controller", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("preserves every saved preset and pending name at capacity, then saves after explicit deletion", () => {
    const storage = new MemoryStorage();
    let name = "";
    let presets: PresetSnapshot[] = [];
    const states: string[] = [];
    const controller = createPresetController({
      getStorage: () => storage,
      getName: () => name,
      getCurrent: () => ({ document: sampleDocument, preferences }),
      cloneDocument: structuredClone,
      clonePreferences: structuredClone,
      checkpointBeforeReplacement: () => true,
      applySnapshot: () => {},
      setPresets: (value) => {
        presets = value;
      },
      setState: (value) => states.push(value),
      clearName: () => {
        name = "";
      },
    });
    for (let index = 0; index < maxPresetCount; index++) {
      name = `보관 ${index}`;
      expect(controller.save()).toBe(true);
    }
    const raw = storage.getItem(presetStorageKey);
    const oldest = presets.at(-1)!.id;
    name = "계속 보관할 새 글";
    expect(controller.save()).toBe(false);
    expect(states.at(-1)).toBe("full");
    expect(name).toBe("계속 보관할 새 글");
    expect(storage.getItem(presetStorageKey)).toBe(raw);
    vi.advanceTimersByTime(1300);
    expect(states.at(-1)).toBe("full");
    expect(controller.remove(presets[0]!.id)).toBe(true);
    expect(states.at(-1)).toBe("idle");
    expect(controller.save()).toBe(true);
    expect(presets).toHaveLength(maxPresetCount);
    expect(presets.some((preset) => preset.id === oldest)).toBe(true);
    controller.dispose();
  });

  it("saves and applies a preset after checking the current draft", async () => {
    const storage = new MemoryStorage();
    const states: string[] = [];
    let name = "예시";
    let presets: PresetSnapshot[] = [];
    let applied: PresetSnapshot | undefined;
    const checkpoint = vi.fn<() => boolean>(() => true);
    const controller = createPresetController({
      getStorage: () => storage,
      getName: () => name,
      getCurrent: () => ({ document: sampleDocument, preferences }),
      cloneDocument: structuredClone,
      clonePreferences: structuredClone,
      checkpointBeforeReplacement: checkpoint,
      applySnapshot: (preset) => (applied = preset),
      setPresets: (value) => (presets = value),
      setState: (value) => states.push(value),
      clearName: () => (name = ""),
    });

    expect(controller.save()).toBe(true);
    expect(presets).toHaveLength(1);
    expect(name).toBe("");
    expect(states.at(-1)).toBe("saved");
    expect(await controller.apply(presets[0]!)).toBe(true);
    expect(checkpoint).toHaveBeenCalledOnce();
    expect(applied?.name).toBe("예시");
    expect(states.at(-1)).toBe("idle");
  });

  it("keeps rename and delete open when storage rejects the write", () => {
    const storage = new MemoryStorage();
    const states: string[] = [];
    let presets: PresetSnapshot[] = [];
    const controller = createPresetController({
      getStorage: () => storage,
      getName: () => "예시",
      getCurrent: () => ({ document: sampleDocument, preferences }),
      cloneDocument: structuredClone,
      clonePreferences: structuredClone,
      checkpointBeforeReplacement: () => true,
      applySnapshot: () => {},
      setPresets: (value) => (presets = value),
      setState: (value) => states.push(value),
      clearName: () => {},
    });
    expect(controller.save()).toBe(true);
    const id = presets[0]!.id;
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });

    expect(controller.rename(id, "새 이름")).toBe(false);
    expect(controller.remove(id)).toBe(false);
    expect(presets[0]?.name).toBe("예시");
    expect(states.at(-1)).toBe("error");
    controller.dispose();
  });

  it("leaves the saved list intact when a read fails but storage would accept writes", () => {
    const storage = new MemoryStorage();
    const states: string[] = [];
    let presets: PresetSnapshot[] = [];
    const controller = createPresetController({
      getStorage: () => storage,
      getName: () => "예시",
      getCurrent: () => ({ document: sampleDocument, preferences }),
      cloneDocument: structuredClone,
      clonePreferences: structuredClone,
      checkpointBeforeReplacement: () => true,
      applySnapshot: () => {},
      setPresets: (value) => (presets = value),
      setState: (value) => states.push(value),
      clearName: () => {},
    });
    expect(controller.save()).toBe(true);
    const original = storage.getItem(presetStorageKey);
    const id = presets[0]!.id;
    const read = vi.spyOn(storage, "getItem");
    const write = vi.spyOn(storage, "setItem");

    for (const update of [
      controller.save,
      () => controller.rename(id, "새 이름"),
      () => controller.remove(id),
    ]) {
      read.mockImplementationOnce(() => {
        throw new Error("Read unavailable");
      });
      expect(update()).toBe(false);
      expect(states.at(-1)).toBe("error");
      expect(storage.getItem(presetStorageKey)).toBe(original);
      expect(presets[0]?.id).toBe(id);
    }
    expect(write).not.toHaveBeenCalled();
    expect(controller.save()).toBe(true);
    expect(presets.map((preset) => preset.id)).toContain(id);
    controller.dispose();
  });

  it("cancels saved feedback when cleared or disposed", () => {
    const states: string[] = [];
    const controller = createPresetController({
      getStorage: () => new MemoryStorage(),
      getName: () => "예시",
      getCurrent: () => ({ document: sampleDocument, preferences }),
      cloneDocument: structuredClone,
      clonePreferences: structuredClone,
      checkpointBeforeReplacement: () => true,
      applySnapshot: () => {},
      setPresets: () => {},
      setState: (value) => states.push(value),
      clearName: () => {},
    });

    controller.save();
    controller.clearState();
    vi.advanceTimersByTime(1300);
    expect(states).toEqual(["saved", "idle"]);

    controller.save();
    controller.dispose();
    vi.advanceTimersByTime(1300);
    expect(states).toEqual(["saved", "idle", "saved"]);
  });
});
