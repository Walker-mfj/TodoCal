import { defineConfig } from "@playwright/test";
import { browsers } from "../../tests/web/browsers";

const baseURL = "http://127.0.0.1:3003";
export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL, trace: "retain-on-failure", timezoneId: "Asia/Ho_Chi_Minh" },
  webServer: {
    command: "next start --hostname 127.0.0.1 --port 3003",
    url: baseURL,
  },
  projects: browsers,
  reporter: "list",
});
