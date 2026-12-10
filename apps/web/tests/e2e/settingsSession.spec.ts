import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  saveWorkspaceSettings,
  setWorkspaceAppearance,
} from "./settingsHelpers";

async function register(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page
    .getByLabel("Email", { exact: true })
    .fill(`settings-${randomUUID()}@example.com`);
  await page
    .getByLabel("Password", { exact: true })
    .fill("Settings-test-password-123");
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Appearance")).toBeEnabled();
}

test("expired access recovers during a combined settings save without losing edits", async ({
  page,
  context,
}, info) => {
  await register(page);
  const identity = (await (await page.request.get("/api/v1/auth/me")).json())
    .user.id;
  await page.getByLabel("Appearance").selectOption("dark");
  await page.locator("summary").filter({ hasText: "Focus & sound" }).click();
  await page.getByLabel("Focus minutes", { exact: true }).fill("35");
  await page.locator("summary").filter({ hasText: "Notifications" }).click();
  await page.getByLabel("Scheduled task reminders").check();
  let refreshes = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/auth/refresh")) refreshes++;
  });
  await context.clearCookies({ name: "focus_session" });
  await saveWorkspaceSettings(page);
  const me = await (await page.request.get("/api/v1/auth/me")).json();
  expect(me.user.id).toBe(identity);
  expect(me.settings.focusMinutes).toBe(35);
  expect(me.settings.appearance).toBe("dark");
  expect(
    (await (await page.request.get("/api/v1/notifications")).json()).preferences
      .taskStart,
  ).toBe(true);
  expect(refreshes).toBe(1);
  await page.screenshot({
    path: info.outputPath("settings-dark-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("settings-dark-mobile.png"),
    fullPage: true,
  });
  await setWorkspaceAppearance(page, "light");
  await page.screenshot({
    path: info.outputPath("settings-light-mobile.png"),
    fullPage: true,
  });
});

test("two tabs share one renewal after the access cookie expires", async ({
  page,
  context,
}) => {
  await register(page);
  const other = await context.newPage();
  await other.goto("/");
  await expect(
    other.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
  let refreshes = 0;
  context.on("request", (r) => {
    if (r.url().endsWith("/auth/refresh")) refreshes++;
  });
  await context.clearCookies({ name: "focus_session" });
  await Promise.all([page.reload(), other.reload()]);
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
  await expect(
    other.getByRole("button", { name: "Settings", exact: true }),
  ).toBeVisible();
  expect(refreshes).toBe(1);
});

test("settings reset when leaving the page and save only changed values", async ({
  page,
}) => {
  await register(page);
  const appearance = page.getByLabel("Appearance");
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  const initial = await appearance.inputValue();
  const changed = initial === "light" ? "dark" : "light";
  await expect(save).toBeDisabled();
  await appearance.selectOption(changed);
  await expect(save).toBeEnabled();
  await appearance.selectOption(initial);
  await expect(save).toBeDisabled();
  await appearance.selectOption(changed);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(appearance).toHaveValue(changed);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Discard and leave" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(appearance).toHaveValue(initial);
  await expect(save).toBeDisabled();
  await appearance.selectOption(changed);
  await saveWorkspaceSettings(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(appearance).toHaveValue(changed);
  await expect(save).toBeDisabled();
});

test("returning to Settings observes the original save until its response updates the theme", async ({
  page,
}) => {
  await register(page);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route("**/api/v1/settings/workspace", async (route) => {
    writes++;
    await hold;
    await route.continue();
  });
  const appearance = page.getByLabel("Appearance");
  const theme = (await appearance.inputValue()) === "light" ? "dark" : "light";
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  try {
    await appearance.selectOption(theme);
    await save.click();
    await expect.poll(() => writes).toBe(1);
    await page.getByRole("button", { name: "Calendar", exact: true }).click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(save).toHaveAttribute("aria-busy", "true");
    await expect(appearance).toBeDisabled();
    await expect(page.getByRole("button", { name: "Retry save" })).toHaveCount(
      0,
    );
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/settings/workspace") &&
        r.request().method() === "PATCH",
    );
    release();
    expect((await response).ok()).toBe(true);
    await expect(page.locator("html")).toHaveAttribute("data-mode", theme);
    await expect(appearance).toBeEnabled();
    await expect(appearance).toHaveValue(theme);
    await expect(save).toBeDisabled();
    await expect(save).toHaveAttribute("aria-busy", "false");
    expect(writes).toBe(1);
  } finally {
    release();
  }
});
