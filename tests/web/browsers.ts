import type { PlaywrightTestConfig } from "@playwright/test";

export const browsers = [
  { name: "chromium", use: { browserName: "chromium", channel: "chromium" } },
  { name: "firefox", use: { browserName: "firefox" } },
  { name: "webkit", use: { browserName: "webkit" } },
] satisfies PlaywrightTestConfig["projects"];
