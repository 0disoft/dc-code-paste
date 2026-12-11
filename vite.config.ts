import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-static";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

function offlineAssetManifest(): Plugin {
  return {
    name: "offline-asset-manifest",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle(_options, bundle) {
      const entries = Object.values(bundle).flatMap((entry) => {
        if (entry.type !== "chunk") return [];
        const modules = entry.moduleIds.filter((id) => !id.startsWith("\0"));
        const isLazyGrammar =
          modules.length > 0 &&
          modules.every((id) =>
            /\/(?:@shikijs\/(?:langs|themes)\/|highlighter\/grammars\/)/.test(
              id.replaceAll("\\", "/"),
            ),
          );
        return isLazyGrammar ? [entry] : [];
      });
      // Dependencies of a required chunk must still be warmed, even if shared with lazy grammars.
      const optional = new Set(entries.map((entry) => entry.fileName));
      for (const entry of Object.values(bundle)) {
        if (entry.type !== "chunk" || entries.includes(entry)) continue;
        for (const dependency of entry.imports) optional.delete(dependency);
      }
      const required = entries.filter((entry) => !optional.has(entry.fileName));
      while (required.length > 0) {
        for (const dependency of required.pop()!.imports) {
          if (optional.delete(dependency)) {
            const entry = bundle[dependency];
            if (entry?.type === "chunk") required.push(entry);
          }
        }
      }
      this.emitFile({
        type: "asset",
        fileName: "offline-optional.json",
        source: JSON.stringify([...optional]),
      });
    },
  };
}

function shikiGrammarChunk(id: string): string | undefined {
  const normalizedId = id.replaceAll("\\", "/");

  if (normalizedId.includes("/node_modules/@shikijs/langs/dist/cpp-macro.mjs")) {
    return "shiki-lang-cpp-macro";
  }

  if (normalizedId.includes("/node_modules/@shikijs/langs/dist/regexp.mjs")) {
    return "shiki-lang-regexp";
  }

  if (normalizedId.includes("/node_modules/@shikijs/langs/dist/glsl.mjs")) {
    return "shiki-lang-glsl";
  }

  return undefined;
}

export default defineConfig(({ command, isPreview }) => ({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter({ fallback: "404.html" }),
      serviceWorker: { register: false },
      paths: {
        base: (command === "serve" && !isPreview ? "" : process.env.BASE_PATH || "") as
          | ""
          | `/${string}`,
      },
    }),
    offlineAssetManifest(),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: "shiki-grammars",
              name: shikiGrammarChunk,
              test: (id) => shikiGrammarChunk(id) !== undefined,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
  },
}));
