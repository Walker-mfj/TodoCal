import { browsers } from "../../tests/web/browsers";
import { defineConfig } from "@playwright/test";
export default defineConfig({
  // The cross-app run owns its own API and rate-limit state.
  testDir:
    process.env["E2E_APP"] === "ecosystem"
      ? "./tests/integration"
      : "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  use: {
    baseURL: process.env["E2E_BASE_URL"] || "http://localhost:3000",
    viewport: { width: 1440, height: 1000 },
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
  },
  projects: browsers,
  reporter: "list",
});
