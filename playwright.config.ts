import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3271";

export default defineConfig({
  testDir: "./test/e2e",
  outputDir: "./.tmp/browser-results",
  forbidOnly: true,
  workers: 2,
  use: { baseURL, serviceWorkers: "block", trace: "retain-on-failure" },
  webServer: {
    command: "node local/scripts/start-standalone.cjs",
    env: { PORT: "3271", HOSTNAME: "127.0.0.1" },
    url: baseURL,
  },
});
