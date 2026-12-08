import type { LanguageInput, LanguageRegistration } from "shiki/core";
import type { EditorKeywordProfile } from "#lib/editor/editor-code-keywords.ts";

export type EditorHighlightProfile = {
  readonly keywords?: EditorKeywordProfile;
  readonly caseInsensitiveKeywords?: boolean;
  readonly lineComments?: readonly string[];
  readonly blockComment?: boolean;
  readonly markdown?: boolean;
};

const slashComments = { lineComments: ["//"], blockComment: true } as const;
const loadHtml = () => import("@shikijs/langs/html").then((module) => module.default);
const loadDiff = () => import("@shikijs/langs/diff").then((module) => module.default);

type SupportedLanguage<Id extends string = string> = {
  readonly id: Id;
  readonly aliases?: readonly string[];
  readonly loadGrammar: Extract<LanguageInput, () => unknown>;
  readonly editor?: EditorHighlightProfile;
  readonly label: string;
  readonly group: SupportedLanguageGroupId;
  readonly shikiLanguage?: string;
};

type SupportedLanguageGroupId = "native" | "web" | "data" | "docs" | "diff" | "script" | "general";

export const supportedLanguageGroupLabels = {
  native: "시스템/네이티브",
  web: "웹/프론트엔드",
  data: "데이터/설정",
  docs: "문서/다이어그램",
  diff: "변경/패치",
  script: "스크립트",
  general: "일반 언어",
} as const satisfies Record<SupportedLanguageGroupId, string>;

export const supportedLanguages = [
  {
    id: "c",
    label: "C",
    group: "native",
    loadGrammar: () => import("@shikijs/langs/c").then((module) => module.default),
    editor: { ...slashComments, keywords: "c" },
  },
  {
    id: "cpp",
    label: "C++",
    group: "native",
    aliases: ["c++", "cc"],
    loadGrammar: () => import("@shikijs/langs/cpp").then((module) => module.default),
    editor: { ...slashComments, keywords: "cpp" },
  },
  // Fairy C grammar attribution is in static/licenses/fairy-c-textmate.txt.
  {
    id: "fairyc",
    label: "Fairy C",
    group: "native",
    aliases: ["fy"],
    loadGrammar: () =>
      import("./grammars/fairyc.tmLanguage.json").then(
        (module) => ({ ...module.default, name: "fairyc" }) as LanguageRegistration,
      ),
    editor: { ...slashComments, keywords: "fairyc" },
  },
  {
    id: "browniec",
    label: "Brownie C",
    group: "native",
    aliases: ["brc"],
    loadGrammar: () =>
      import("./grammars/browniec.tmLanguage.json").then((module) => module.default),
    editor: { ...slashComments, keywords: "browniec" },
  },
  {
    id: "csharp",
    label: "C#",
    group: "native",
    aliases: ["c#", "cs"],
    loadGrammar: () => import("@shikijs/langs/csharp").then((module) => module.default),
    editor: { ...slashComments },
  },
  {
    id: "asm",
    label: "Assembly",
    group: "native",
    aliases: ["assembly", "nasm", "yasm"],
    loadGrammar: () => import("@shikijs/langs/asm").then((module) => module.default),
    editor: { lineComments: [";", "#"], keywords: "asm" },
  },
  {
    id: "rust",
    label: "Rust",
    group: "native",
    aliases: ["rs"],
    loadGrammar: () => import("@shikijs/langs/rust").then((module) => module.default),
    editor: { ...slashComments, keywords: "rust" },
  },
  {
    id: "zig",
    label: "Zig",
    group: "native",
    loadGrammar: () => import("@shikijs/langs/zig").then((module) => module.default),
    editor: { ...slashComments },
  },
  {
    id: "javascript",
    label: "JavaScript",
    group: "web",
    aliases: ["js", "mjs"],
    loadGrammar: () => import("@shikijs/langs/javascript").then((module) => module.default),
    editor: { ...slashComments, keywords: "javascript" },
  },
  {
    id: "typescript",
    label: "TypeScript",
    group: "web",
    aliases: ["ts", "mts"],
    loadGrammar: () => import("@shikijs/langs/typescript").then((module) => module.default),
    editor: { ...slashComments, keywords: "typescript" },
  },
  {
    id: "jsx",
    label: "React JSX",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/jsx").then((module) => module.default),
    editor: { ...slashComments, keywords: "typescript" },
  },
  {
    id: "tsx",
    label: "React TSX",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/tsx").then((module) => module.default),
    editor: { ...slashComments, keywords: "typescript" },
  },
  {
    id: "svelte",
    label: "Svelte",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/svelte").then((module) => module.default),
    editor: { lineComments: ["<!--"] },
  },
  {
    id: "astro",
    label: "Astro",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/astro").then((module) => module.default),
    editor: { lineComments: ["<!--"] },
  },
  {
    id: "html",
    label: "HTML",
    group: "web",
    loadGrammar: loadHtml,
    editor: { lineComments: ["<!--"] },
  },
  {
    id: "css",
    label: "CSS",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/css").then((module) => module.default),
    editor: { blockComment: true },
  },
  {
    id: "tailwind",
    label: "Tailwind CSS",
    group: "web",
    shikiLanguage: "html",
    loadGrammar: loadHtml,
    editor: { lineComments: ["<!--"] },
  },
  {
    id: "unocss",
    label: "UnoCSS",
    group: "web",
    shikiLanguage: "html",
    loadGrammar: loadHtml,
    editor: { lineComments: ["<!--"] },
  },
  {
    id: "php",
    label: "PHP",
    group: "web",
    loadGrammar: () => import("@shikijs/langs/php").then((module) => module.default),
  },
  {
    id: "json",
    label: "JSON",
    group: "data",
    aliases: ["jsonc"],
    loadGrammar: () => import("@shikijs/langs/json").then((module) => module.default),
    editor: { keywords: "json" },
  },
  {
    id: "yaml",
    label: "YAML",
    group: "data",
    aliases: ["yml"],
    loadGrammar: () => import("@shikijs/langs/yaml").then((module) => module.default),
    editor: { lineComments: ["#"], keywords: "yaml" },
  },
  {
    id: "toml",
    label: "TOML",
    group: "data",
    loadGrammar: () => import("@shikijs/langs/toml").then((module) => module.default),
    editor: { lineComments: ["#"], keywords: "toml" },
  },
  {
    id: "sql",
    label: "SQL",
    group: "data",
    aliases: ["mysql", "postgres", "postgresql", "sqlite", "sqlite3", "mssql"],
    loadGrammar: () => import("@shikijs/langs/sql").then((module) => module.default),
    editor: { lineComments: ["--"], caseInsensitiveKeywords: true, keywords: "sql" },
  },
  {
    id: "markdown",
    label: "Markdown",
    group: "docs",
    aliases: ["md", "mdx"],
    loadGrammar: () => import("@shikijs/langs/markdown").then((module) => module.default),
    editor: { markdown: true },
  },
  {
    id: "mermaid",
    label: "Mermaid",
    group: "docs",
    aliases: ["mmd"],
    loadGrammar: () => import("@shikijs/langs/mermaid").then((module) => module.default),
    editor: { lineComments: ["%%"], keywords: "mermaid" },
  },
  {
    id: "diff",
    label: "Diff",
    group: "diff",
    aliases: ["udiff"],
    loadGrammar: loadDiff,
  },
  {
    id: "patch",
    label: "Patch",
    group: "diff",
    shikiLanguage: "diff",
    loadGrammar: loadDiff,
  },
  {
    id: "bash",
    label: "Bash",
    group: "script",
    aliases: ["shell", "sh", "zsh"],
    loadGrammar: () => import("@shikijs/langs/bash").then((module) => module.default),
    editor: { lineComments: ["#"], keywords: "bash" },
  },
  {
    id: "python",
    label: "Python",
    group: "script",
    aliases: ["py"],
    loadGrammar: () => import("@shikijs/langs/python").then((module) => module.default),
    editor: { lineComments: ["#"], keywords: "python" },
  },
  {
    id: "java",
    label: "Java",
    group: "general",
    loadGrammar: () => import("@shikijs/langs/java").then((module) => module.default),
    editor: { ...slashComments, keywords: "java" },
  },
  {
    id: "go",
    label: "Go",
    group: "general",
    loadGrammar: () => import("@shikijs/langs/go").then((module) => module.default),
    editor: { ...slashComments, keywords: "go" },
  },
  {
    id: "haskell",
    label: "Haskell",
    group: "general",
    aliases: ["hs"],
    loadGrammar: () => import("@shikijs/langs/haskell").then((module) => module.default),
    editor: { lineComments: ["--"] },
  },
  {
    id: "scala",
    label: "Scala",
    group: "general",
    loadGrammar: () => import("@shikijs/langs/scala").then((module) => module.default),
    editor: { ...slashComments },
  },
  {
    id: "julia",
    label: "Julia",
    group: "general",
    loadGrammar: () => import("@shikijs/langs/julia").then((module) => module.default),
    editor: { ...slashComments },
  },
  {
    id: "mojo",
    label: "Mojo",
    group: "general",
    loadGrammar: () => import("@shikijs/langs/mojo").then((module) => module.default),
    editor: { ...slashComments },
  },
] as const satisfies readonly SupportedLanguage[];

export const supportedLanguageGroups = Object.entries(supportedLanguageGroupLabels)
  .map(([id, label]) => ({
    id: id as SupportedLanguageGroupId,
    label,
    languages: supportedLanguages.filter((language) => language.group === id),
  }))
  .filter((group) => group.languages.length > 0);

export const supportedThemes = [
  { id: "github-dark", label: "GitHub Dark" },
  { id: "github-light", label: "GitHub Light" },
  { id: "github-dark-dimmed", label: "GitHub Dark Dimmed" },
  { id: "github-dark-high-contrast", label: "GitHub Dark Contrast" },
  { id: "github-light-high-contrast", label: "GitHub Light Contrast" },
  { id: "vitesse-dark", label: "Vitesse Dark" },
  { id: "vitesse-light", label: "Vitesse Light" },
  { id: "vitesse-black", label: "Vitesse Black" },
  { id: "min-light", label: "Min Light" },
  { id: "min-dark", label: "Min Dark" },
  { id: "dracula", label: "Dracula" },
  { id: "dracula-soft", label: "Dracula Soft" },
  { id: "one-dark-pro", label: "One Dark Pro" },
  { id: "one-light", label: "One Light" },
  { id: "catppuccin-mocha", label: "Catppuccin Mocha" },
  { id: "catppuccin-macchiato", label: "Catppuccin Macchiato" },
  { id: "catppuccin-frappe", label: "Catppuccin Frappe" },
  { id: "catppuccin-latte", label: "Catppuccin Latte" },
  { id: "tokyo-night", label: "Tokyo Night" },
  { id: "night-owl", label: "Night Owl" },
  { id: "night-owl-light", label: "Night Owl Light" },
  { id: "nord", label: "Nord" },
  { id: "kanagawa-wave", label: "Kanagawa Wave" },
  { id: "kanagawa-dragon", label: "Kanagawa Dragon" },
  { id: "kanagawa-lotus", label: "Kanagawa Lotus" },
  { id: "rose-pine", label: "Rose Pine" },
  { id: "rose-pine-moon", label: "Rose Pine Moon" },
  { id: "rose-pine-dawn", label: "Rose Pine Dawn" },
  { id: "gruvbox-dark-medium", label: "Gruvbox Dark" },
  { id: "gruvbox-light-medium", label: "Gruvbox Light" },
  { id: "solarized-dark", label: "Solarized Dark" },
  { id: "solarized-light", label: "Solarized Light" },
  { id: "monokai", label: "Monokai" },
  { id: "material-theme-palenight", label: "Material Palenight" },
  { id: "dark-plus", label: "VS Code Dark+" },
  { id: "light-plus", label: "VS Code Light+" },
] as const satisfies readonly { id: string; label: string }[];

export type DcLanguageId = (typeof supportedLanguages)[number]["id"];
export type DcThemeId = (typeof supportedThemes)[number]["id"];

export const defaultLanguage: DcLanguageId = "cpp";
export const defaultTheme: DcThemeId = "catppuccin-mocha";

const languageById = new Map<string, SupportedLanguage<DcLanguageId>>();
const languageByFence = new Map<string, DcLanguageId>();
for (const entry of supportedLanguages as readonly SupportedLanguage<DcLanguageId>[]) {
  languageById.set(entry.id, entry);
  languageByFence.set(entry.id, entry.id);
  for (const alias of entry.aliases ?? []) languageByFence.set(alias, entry.id);
}

export function isSupportedLanguage(value: string): value is DcLanguageId {
  return languageById.has(value);
}

export function languageDefinition(id: DcLanguageId): SupportedLanguage<DcLanguageId> {
  return languageById.get(id)!;
}

export function resolveMarkdownLanguage(value: string | undefined): DcLanguageId | undefined {
  return value === undefined ? undefined : languageByFence.get(value.trim().toLowerCase());
}

export function isSupportedTheme(value: string): value is DcThemeId {
  return supportedThemes.some((theme) => theme.id === value);
}

export function shikiLanguageFor(language: DcLanguageId): string {
  return languageDefinition(language).shikiLanguage ?? language;
}
