import { test, expect, type Page } from "@playwright/test";
import { setWorkspaceAppearance } from "./settingsHelpers";
const password = "A-strong-test-password-123";
async function signIn(page: Page, email: string, register = false) {
  await page.goto("/");
  if (register)
    await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page
    .getByRole("button", {
      name: register ? "Create account" : "Sign in",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("heading", { name: "A week with room to focus." }),
  ).toBeVisible();
}
test("real API: tasks, recurrence, groups, progress, theme and second-browser persistence", async ({
  page,
  browser,
}) => {
  const email = `workspace-${Date.now()}@example.com`;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, email, true);
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await page.getByLabel("Task title").fill("Read without a timer");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Read without a timer/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Read without a timer/ }).click();
  await expect(page.getByText("No focus goal", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  const date = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  await page.getByLabel("Scheduled date").fill(date);
  await page.getByLabel("Start time", { exact: true }).fill("09:00");
  await page.getByLabel("End time", { exact: true }).fill("09:30");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await page.getByLabel("Task title").fill("Daily practice");
  await page.getByLabel("Scheduled date").fill(date);
  await page
    .getByRole("combobox", { name: "Repeat", exact: true })
    .selectOption("daily");
  await page.getByLabel("Repeat until (inclusive)").fill(date);
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  await page.getByRole("button", { name: "Groups", exact: true }).click();
  await page.getByLabel("Group name").fill("Personal");
  await page.getByRole("button", { name: "Create group", exact: true }).click();
  await expect(page.locator(".group-row")).toContainText("Personal");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await setWorkspaceAppearance(page, "dark");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(page.locator(".fc-event")).toHaveCount(2);
  await page.screenshot({
    path: "test-results/clear-week-dark.png",
    fullPage: true,
  });
  const second = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    timezoneId: "America/Los_Angeles",
  });
  const other = await second.newPage();
  await signIn(other, email);
  await expect(other.locator("html")).toHaveAttribute("data-mode", "dark");
  await expect(other.locator(".fc-event")).toHaveCount(2);
  await expect(
    other.locator(".fc-event").filter({ hasText: "Read without a timer" }),
  ).toHaveAccessibleName(/T09:00/);
  await other.getByRole("button", { name: "Tasks", exact: true }).click();
  await other
    .getByRole("button", { name: "Complete Read without a timer", exact: true })
    .click();
  await expect(other.locator(".progress-hero")).toContainText("1 of 2");
  await page.reload();
  await expect(page.locator(".progress-hero")).toContainText("1 of 2");
  await page.getByRole("button", { name: "Progress", exact: true }).click();
  await page.getByLabel("Progress period").selectOption("month");
  await expect(page.locator(".report-days .day-progress")).toHaveCount(
    new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0).getDate(),
  );
  await page
    .locator(".report-days .day-progress")
    .filter({ hasText: new Date(date + "T12:00:00").getDate().toString() })
    .first()
    .click();
  await expect(page.locator(".day-detail")).toBeVisible();
  await page.screenshot({
    path: "test-results/clear-week-month.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Close day details" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await setWorkspaceAppearance(page, "light");
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.screenshot({
    path: "test-results/clear-week-light.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect
    .poll(async () => {
      const edge = await page
        .locator(".fc-col-header-cell")
        .last()
        .boundingBox();
      const card = await page.locator(".calendar-card").boundingBox();
      return edge!.x + edge!.width <= card!.x + card!.width;
    })
    .toBe(true);
  await page.screenshot({
    path: "test-results/clear-week-1024.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(1024);
  expect(errors).toEqual([]);
  await second.close();
});
test("expired session keeps the original account draft and never shows it to another account", async ({
  page,
  context,
}) => {
  const a = `draft-a-${Date.now()}@example.com`,
    b = `draft-b-${Date.now()}@example.com`;
  await signIn(page, a, true);
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await page.getByLabel("Task title").fill("Private unfinished draft");
  await context.clearCookies();
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await signIn(page, b, true);
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await expect(page.getByLabel("Task title")).toHaveValue("");
  await page.getByRole("button", { name: "Close editor" }).click();
  await page.getByRole("button", { name: /^Account:/ }).click();
  await page
    .getByRole("dialog", { name: "Account options" })
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  // Clicking starts async logout; navigation must wait until credentials and
  // the account UI have both been cleared.
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  await signIn(page, a);
  await expect(page.getByLabel("Task title")).toHaveValue(
    "Private unfinished draft",
  );
  await page.getByRole("button", { name: "Retry save", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  await expect(
    page.getByRole("button", { name: /^Private unfinished draft/ }),
  ).toBeVisible();
});
test("calendar click/selection, filtered progress, conflicts, offline writes and stopping recurrence", async ({
  page,
  context,
  browser,
}) => {
  const email = `calendar-${Date.now()}@example.com`;
  await signIn(page, email, true);
  const todayColumn = page.locator(".fc-timegrid-col.fc-day-today");
  const morningSlot = page.locator(
    '.fc-timegrid-slot-lane[data-time="09:00:00"]',
  );
  await morningSlot.scrollIntoViewIfNeeded();
  const box = await todayColumn.boundingBox();
  let slot = await page
    .locator('.fc-timegrid-slot[data-time="09:00:00"]')
    .last()
    .boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, slot!.y + 5);
  await expect(page.getByLabel("Start time", { exact: true })).toHaveValue(
    "09:00",
  );
  await expect(page.getByLabel("End time", { exact: true })).toHaveValue(
    "09:30",
  );
  await page.getByRole("button", { name: "Close editor" }).click();
  await expect(page.getByLabel("Start time", { exact: true })).toBeHidden();
  await expect
    .poll(async () => (await todayColumn.boundingBox())?.width)
    .toBeCloseTo(box!.width, 0);
  // Reveal both endpoints and remeasure after the editor restores grid width.
  await page
    .locator('.fc-timegrid-slot-lane[data-time="10:00:00"]')
    .scrollIntoViewIfNeeded();
  await morningSlot.scrollIntoViewIfNeeded();
  const selectionColumn = (await todayColumn.boundingBox())!;
  slot = await page
    .locator('.fc-timegrid-slot[data-time="09:00:00"]')
    .last()
    .boundingBox();
  const endSlot = await page
    .locator('.fc-timegrid-slot[data-time="10:00:00"]')
    .last()
    .boundingBox();
  await page.mouse.move(
    selectionColumn.x + selectionColumn.width / 2,
    slot!.y + 5,
  );
  await page.mouse.down();
  await page.mouse.move(
    selectionColumn.x + selectionColumn.width / 2,
    endSlot!.y + endSlot!.height * 0.75,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(page.getByLabel("Start time", { exact: true })).toHaveValue(
    "09:00",
  );
  await expect(page.getByLabel("End time", { exact: true })).toHaveValue(
    "10:30",
  );
  await page.getByLabel("Task title").fill("Shared revision task");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  const second = await browser.newContext();
  const other = await second.newPage();
  await signIn(other, email);
  await other.getByRole("button", { name: "Tasks", exact: true }).click();
  await other
    .locator(".task-open")
    .filter({ hasText: "Shared revision task" })
    .click();
  await other.getByRole("button", { name: "Edit task", exact: true }).click();
  await other.getByLabel("Task title").fill("Changed in second browser");
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  await page
    .locator(".task-open")
    .filter({ hasText: "Shared revision task" })
    .click();
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  await page.getByLabel("Task title").fill("My conflicting draft");
  await other
    .getByRole("button", { name: "Save changes", exact: true })
    .click();
  await expect(other.getByLabel("Task title")).toBeHidden();
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.locator(".detail-panel [role=alert]")).toContainText(
    "changed elsewhere",
  );
  await expect(page.getByLabel("Task title")).toHaveValue(
    "My conflicting draft",
  );
  await page.screenshot({ path: "test-results/acceptance-conflict.png" });
  await page.getByRole("button", { name: "Discard draft and reload" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Discard and reload" })
    .click();
  await expect(page.locator(".task-open")).toContainText(
    "Changed in second browser",
  );
  await page.getByLabel("Search tasks").fill("nothing matches");
  await expect(page.locator(".progress-hero")).toContainText("0 of 1");
  await page.getByLabel("Search tasks").fill("");
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await page.getByLabel("Task title").fill("Offline draft");
  await context.setOffline(true);
  await expect(
    page.getByRole("button", { name: "Create task", exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Task title")).toHaveValue("Offline draft");
  await context.setOffline(false);
  await expect(
    page.getByRole("button", { name: "Create task", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("combobox", { name: "Repeat", exact: true })
    .selectOption("weekly");
  const date = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(
      new Date(),
    ),
  );
  await page.getByLabel("Scheduled date").fill(date);
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  await page.locator(".task-open").filter({ hasText: "Offline draft" }).click();
  await page.getByRole("button", { name: "Delete task", exact: true }).click();
  const confirmation = page.getByRole("dialog", {
    name: "Delete repeating task",
  });
  await expect(
    confirmation.getByRole("button", {
      name: "This and following",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    confirmation.getByRole("checkbox", { name: /Include completed/ }),
  ).toHaveCount(0);
  await confirmation
    .getByRole("button", { name: "This and following", exact: true })
    .click();
  await expect(
    page.getByText("Repeating tasks deleted", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(
    page.locator(".task-open").filter({ hasText: "Offline draft" }),
  ).toBeVisible();
  await second.close();
});

test("changing report periods cancels an in-flight read without page errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, `cancel-report-${Date.now()}@example.com`, true);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/reports/period?period=week&*", async (route) => {
    await held;
    await route.abort();
  });
  const requested = page.waitForRequest((request) =>
    request.url().includes("/reports/period?period=week&"),
  );
  await page.getByRole("button", { name: "Progress", exact: true }).click();
  const week = await requested;
  const canceled = page.waitForEvent("requestfailed", {
    predicate: (request) => request === week,
  });
  await page.getByLabel("Progress period").selectOption("month");
  await expect(page.locator(".report-days.month")).toBeVisible();
  release();
  await canceled;
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  await page
    .getByLabel("Task title")
    .fill("Still connected after cancellation");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  expect(errors).toEqual([]);
});

test("manual task order survives a reload and supports the keyboard", async ({
  page,
}) => {
  await signIn(page, `order-${Date.now()}@example.com`, true);
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  for (const title of ["First task", "Second task"]) {
    await page
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    await page.getByLabel("Task title").fill(title);
    await page
      .getByRole("button", { name: "Create task", exact: true })
      .click();
    await expect(page.getByLabel("Task title")).toBeHidden();
  }
  const handles = page.getByRole("button", { name: /^Reorder / });
  const initial = await handles.first().getAttribute("aria-label");
  const moved = await handles.last().getAttribute("aria-label");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const from = (await handles.last().boundingBox())!;
  const to = (await handles.first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 5,
  });
  const lifted = page.locator('[data-lifted="true"] > div');
  await expect(lifted).toHaveCSS("pointer-events", "none");
  await expect
    .poll(() =>
      lifted.evaluate(
        (el) => new DOMMatrix(getComputedStyle(el).transform).m42,
      ),
    )
    .toBeLessThan(-5);
  await page.mouse.up();
  await expect(handles.first()).toHaveAttribute("aria-label", moved!);
  await page.reload();
  await page.getByRole("button", { name: "Tasks", exact: true }).click();
  await expect(handles.first()).toHaveAttribute("aria-label", moved!);
  await handles.first().press("ArrowDown");
  await expect(handles.first()).toHaveAttribute("aria-label", initial!);
});
