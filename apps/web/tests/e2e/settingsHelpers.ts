import { expect, type Locator, type Page } from "@playwright/test";

export async function saveWorkspaceSettings(
  page: Page,
  activate: (save: Locator) => Promise<unknown> = (save) => save.click(),
) {
  const save = page.getByRole("button", { name: "Save changes", exact: true });
  await expect(save).toBeEnabled();
  // Consecutive saves can finish within the previous toast's lifetime.
  const confirmation = page.getByText("Changes saved.", { exact: true });
  await expect(confirmation).toHaveCount(0);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/v1/settings/workspace" &&
        response.request().method() === "PATCH" &&
        response.ok(),
    ),
    activate(save),
  ]);
  await expect(confirmation).toBeVisible();
  await expect(save).toHaveAttribute("aria-busy", "false");
  await expect(save).toBeDisabled();
}

export async function setWorkspaceAppearance(
  page: Page,
  theme: string,
  activate?: (save: Locator) => Promise<unknown>,
) {
  const appearance = page.getByLabel("Appearance");
  await expect(appearance).toBeEnabled();
  if ((await appearance.inputValue()) !== theme) {
    await appearance.selectOption(theme);
    await saveWorkspaceSettings(page, activate);
  } else {
    await expect(
      page.getByRole("button", { name: "Save changes", exact: true }),
    ).toBeDisabled();
  }
  await expect(page.locator("html")).toHaveAttribute("data-mode", theme);
}
