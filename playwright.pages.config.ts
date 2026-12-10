import { defineConfig } from "@playwright/test";
import config from "./playwright.config.ts";

const port = 4174;
const baseURL = `http://127.0.0.1:${port}/dc-code-paste/`;

export default defineConfig({
  ...config,
  grep: /@pages-smoke/,
  retries: 0,
  workers: 1,
  use: { ...config.use, baseURL, trace: "retain-on-failure" },
  webServer: {
    command: `bun tests/fixtures/serve-pages-build.ts ${port}`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
