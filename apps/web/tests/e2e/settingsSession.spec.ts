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

for (const reopenWhileSaving of [false, true]) {
  test(`settings save survives navigation (reopen while saving: ${reopenWhileSaving})`, async ({
    page,
  }) => {
    await register(page);
    const me = await (await page.request.get("/api/v1/auth/me")).json();
    const appearance = page.getByLabel("Appearance");
    const save = page.getByRole("button", {
      name: "Save changes",
      exact: true,
    });
    const changed = me.settings.appearance === "light" ? "dark" : "light";
    await appearance.selectOption(changed);
    await page.locator("summary").filter({ hasText: "Focus & sound" }).click();
    await page.getByLabel("Focus minutes", { exact: true }).fill("35");
    await page.locator("summary").filter({ hasText: "Notifications" }).click();
    await page.getByLabel("Scheduled task reminders").check();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/api/v1/settings/workspace",
      async (route) => {
        await gate;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await Promise.all([
        page.waitForRequest("**/api/v1/settings/workspace"),
        save.click(),
      ]);
      await expect(save).toHaveAttribute("aria-busy", "true");
      await page.getByRole("button", { name: "Calendar", exact: true }).click();
      await expect(appearance).toHaveCount(0);
      if (reopenWhileSaving) {
        await page
          .getByRole("button", { name: "Settings", exact: true })
          .click();
        await expect(save).toHaveAttribute("aria-busy", "true");
        await expect(appearance).toBeDisabled();
        await expect(
          page.getByRole("button", { name: "Retry save" }),
        ).toHaveCount(0);
      }
      const completed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/v1/settings/workspace" &&
          response.request().method() === "PATCH" &&
          response.ok(),
      );
      release();
      await completed;
      await expect(page.locator("html")).toHaveAttribute("data-mode", changed);
      const commandKey = `focus:command:${me.user.id}:workspace-settings`;
      await expect
        .poll(() =>
          page.evaluate((key) => sessionStorage.getItem(key), commandKey),
        )
        .toBeNull();

      if (!reopenWhileSaving)
        await page
          .getByRole("button", { name: "Settings", exact: true })
          .click();
      await expect(appearance).toHaveValue(changed);
      await expect(appearance).toBeEnabled();
      await page
        .locator("summary")
        .filter({ hasText: "Focus & sound" })
        .click();
      await expect(page.getByLabel("Focus minutes")).toHaveValue("35");
      await page
        .locator("summary")
        .filter({ hasText: "Notifications" })
        .click();
      await expect(page.getByLabel("Scheduled task reminders")).toBeChecked();
      await expect(save).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Retry save" }),
      ).toHaveCount(0);
    } finally {
      release();
    }
  });
}
