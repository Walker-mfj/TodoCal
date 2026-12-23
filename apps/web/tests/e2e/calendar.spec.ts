import { test, expect } from "./fixtures";
import type { Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 1600 } });

async function settleCalendarLayout(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
}

async function dragMinutes(page: Page, title: string, minutes: number) {
  const event = page.locator(".fc-timegrid-event").filter({ hasText: title });
  await event.hover(); // Wait for layout and initial calendar scrolling to settle.
  const box = await event.boundingBox();
  const slot = await page
    .locator('.fc-timegrid-slot[data-time="09:00:00"]')
    .last()
    .boundingBox();
  const nextSlot = await page
    .locator('.fc-timegrid-slot[data-time="09:30:00"]')
    .last()
    .boundingBox();
  // Use row pitch (including collapsed borders), not the cell's content height.
  // FullCalendar centers the subject within its 30-minute hit row. Start
  // in the second snap and land inside (not on the edge of) the target snap.
  const x = box!.x + box!.width / 2;
  const pitch = nextSlot!.y - slot!.y;
  const y = box!.y + pitch * 0.75;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + (minutes * pitch) / 30 + pitch / 8, {
    steps: 15,
  });
  await page.mouse.up();
}
test("calendar drag snaps, Undo restores, resize saves, and Month moves preserve time", async ({
  page,
  auth,
}) => {
  const { today: date, send } = auth;
  const task = await send("/tasks", {
    title: "Move this task",
    scheduledDate: date,
    startTime: "09:00",
    endTime: "10:00",
    deadline: `${date}T12:00:00Z`,
  });
  await page.reload();
  await expect(page.locator(".fc-timegrid-event")).toBeVisible();
  await dragMinutes(page, "Move this task", 75);
  await expect(
    page.getByRole("button", { name: "Undo", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".toast-actions")).toHaveCSS("display", "flex");
  await expect(page.locator(".toast-actions")).toHaveCSS("gap", "12px");
  let current = await (
    await page.request.get(`/api/v1/tasks/${task.id}`)
  ).json();
  expect(current.startTime).toBe("10:15");
  expect(current.endTime).toBe("11:15");
  expect(current.deadline).toBe(`${date}T12:00:00Z`);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json())
          .startTime,
    )
    .toBe("09:00");
  const event = page
    .locator(".fc-timegrid-event")
    .filter({ hasText: "Move this task" });
  await expect(page.locator(".undo-toast")).toBeHidden();
  await expect(event).toHaveClass(/fc-event-resizable/);
  await event.hover();
  const edge = event.locator(".fc-event-resizer-end");
  const edgeBox = await edge.boundingBox();
  const slot = await page
    .locator('.fc-timegrid-slot[data-time="09:00:00"]')
    .last()
    .boundingBox();
  await page.mouse.move(
    edgeBox!.x + edgeBox!.width / 2,
    edgeBox!.y + edgeBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    edgeBox!.x + edgeBox!.width / 2,
    edgeBox!.y + edgeBox!.height / 2 + slot!.height,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json())
          .endTime,
    )
    .toBe("10:30");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const from = page
    .locator(".fc-daygrid-event")
    .filter({ hasText: "Move this task" });
  const next = new Date(date + "T12:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  const nextDate = next.toISOString().slice(0, 10);
  const target = page.locator(`.fc-daygrid-day[data-date="${nextDate}"]`);
  await from.dragTo(target);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json())
          .scheduledDate,
    )
    .toBe(nextDate);
  current = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
  expect(current.startTime).toBe("09:00");
  expect(current.endTime).toBe("10:30");
});
test("calendar sidebar editor assigns a time, clear-time drop and uncertain retry preserve identity", async ({
  page,
  auth,
}) => {
  const { today: date, send } = auth;
  const task = await send("/tasks", { title: "From unscheduled" });
  await page.reload();
  await page.locator(".unscheduled-section summary").click();
  const panel = page.locator(".unscheduled-section[open]");
  await panel.getByRole("button", { name: /^From unscheduled/ }).click();
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  await page.getByLabel("Scheduled date").fill(date);
  await page.getByLabel("Start time", { exact: true }).fill("09:00");
  await page.getByLabel("End time", { exact: true }).fill("09:30");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  let current = await (
    await page.request.get(`/api/v1/tasks/${task.id}`)
  ).json();
  expect(current.startTime).toBe("09:00");
  expect(current.endTime).toBe("09:30");
  const requests: { body: string | null; key: string | undefined }[] = [];
  await page.route("**/api/v1/tasks/*/schedule", async (route) => {
    requests.push({
      body: route.request().postData(),
      key: route.request().headers()["idempotency-key"],
    });
    if (requests.length === 1)
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: "Simulated save failure" } }),
      });
    else await route.continue();
  });
  await dragMinutes(page, "From unscheduled", 30);
  await expect(
    page.getByRole("button", { name: "Retry calendar change" }),
  ).toBeVisible();
  current = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
  expect(current.startTime).toBe("09:00");
  await expect(page.locator(".fc-timegrid-event")).toHaveAttribute(
    "aria-label",
    new RegExp("T09:00"),
  );
  await expect(
    page.getByRole("button", { name: "Reconnect", exact: true }),
  ).toHaveCount(0);
  expect(requests).toHaveLength(1);
  await expect(
    page.getByRole("button", { name: "Retry calendar change" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Retry calendar change" }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json())
          .startTime,
    )
    .toBe("09:30");
  expect(requests[1]).toEqual(requests[0]);
  await page.unroute("**/api/v1/tasks/*/schedule");
  const event = page.locator(".fc-timegrid-event");
  // The API write is visible before query invalidation and the retry command
  // finish. Wait for the refreshed, editable event before starting another drag.
  await expect(event).toHaveAttribute("aria-label", /T09:30/);
  await expect(event).toHaveClass(/fc-event-draggable/);
  const allDay = page.locator(".fc-daygrid-day.fc-day-today");
  await event.dragTo(allDay);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/v1/tasks/${task.id}`)).json())
          .startTime,
    )
    .toBeNull();
  current = await (await page.request.get(`/api/v1/tasks/${task.id}`)).json();
  expect(current.scheduledDate).toBe(date);
  expect(current.endTime).toBeNull();
});

test("task creation journey: select, validate, preview, save and preserve calendar position", async ({
  page,
  auth,
}) => {
  // Establish the viewport before interacting: resizing intentionally triggers
  // calendar auto-scroll and must not race the save-position baseline below.
  await page.setViewportSize({ width: 1440, height: 900 });
  const { today: date } = auth;
  await test.step("Select a time range without page errors", async () => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const column = page.locator(".fc-timegrid-col.fc-day-today");
    const start = page
      .locator('.fc-timegrid-slot[data-time="09:00:00"]')
      .last();
    await start.scrollIntoViewIfNeeded();
    const col = (await column.boundingBox())!;
    const from = (await start.boundingBox())!;
    const to = (await page
      .locator('.fc-timegrid-slot[data-time="10:00:00"]')
      .last()
      .boundingBox())!;
    await page.mouse.move(col.x + col.width / 2, from.y + 4);
    await page.mouse.down();
    await page.mouse.move(col.x + col.width / 2, to.y + 4, { steps: 12 });
    await expect(page.locator(".fc-event-mirror")).toBeVisible();
    expect(errors).toEqual([]);
    await page.mouse.up();
    await expect(page.getByLabel("Task title")).toBeVisible();
    expect(errors).toEqual([]);
  });
  await test.step("Validate required title and focus", async () => {
    await page
      .getByRole("button", { name: "Create task", exact: true })
      .click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Task title is required." }),
    ).toBeVisible();
    await expect(page.getByLabel("Task title")).toBeFocused();
    await page.screenshot({
      path: test.info().outputPath("custom-validation.png"),
    });
  });
  await test.step("Preview unsaved content and save immediately", async () => {
    const longTitle = "Draft " + "x".repeat(294);
    await page.getByLabel("Task title").pressSequentially(longTitle);
    await expect(page.getByLabel("Task title")).toHaveValue(longTitle);
    await expect(page.locator(".fc-event-draft")).toContainText(longTitle);
    await page.getByLabel("Task title").fill("");
    await page.getByLabel("Task title").pressSequentially("Draft appointment");
    await expect(page.getByLabel("Task title")).toHaveValue(
      "Draft appointment",
    );
    const preview = page.locator(".fc-event-draft");
    await expect(preview).toContainText("Draft appointment");
    await expect(preview).toContainText("Draft");
    expect(
      (await (await page.request.get("/api/v1/tasks")).json()).items,
    ).toHaveLength(0);
    await page.getByLabel("Start time", { exact: true }).fill("10:00");
    await page.getByLabel("End time", { exact: true }).fill("11:00");
    await expect(preview).toContainText("10:00");
    await page
      .getByRole("button", { name: "Create task", exact: true })
      .click();
    await expect(preview).toHaveCount(0);
    await expect(
      page.locator(".fc-event").filter({ hasText: "Draft appointment" }),
    ).toHaveCount(1);
    await expect(page.getByLabel("Task title")).toBeHidden();
    await expect(
      page.locator(".fc-event").filter({ hasText: "Draft appointment" }),
    ).toBeVisible({ timeout: 3000 });
  });
  await test.step("Repeating task also appears immediately", async () => {
    const title = "Immediate repeating task";
    await page
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    await page.getByLabel("Task title").fill(title);
    await page.getByLabel("Scheduled date").fill(date);
    await page
      .getByRole("combobox", { name: "Repeat", exact: true })
      .selectOption("daily");
    await page
      .getByRole("button", { name: "Create task", exact: true })
      .click();
    await expect(page.getByLabel("Task title")).toBeHidden();
    await expect(
      page.locator(".fc-event").filter({ hasText: title }).first(),
    ).toBeVisible({ timeout: 3000 });
  });
  await test.step("Off-week creation preserves date and scroll", async () => {
    const heading = await page.locator(".fc-toolbar-title").textContent();
    const slots = page.locator(".fc-timegrid-slots");
    await settleCalendarLayout(page);
    const before = await slots.evaluate((element) => {
      const scroller = element.closest(".fc-scroller")!;
      scroller.scrollTop = scroller.scrollTop > 260 ? 140 : 420;
      return scroller.scrollTop;
    });
    const next = new Date(date + "T12:00:00Z");
    next.setUTCDate(next.getUTCDate() + 14);
    await expect(page.getByPlaceholder("Search tasks…")).toHaveCount(0);
    await page
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    await page.getByLabel("Task title").fill("Visible after save");
    await page
      .getByLabel("Scheduled date")
      .fill(next.toISOString().slice(0, 10));
    await page
      .getByRole("button", { name: "Create task", exact: true })
      .click();
    await expect(page.getByLabel("Task title")).toBeHidden();
    await expect(page.locator(".fc-toolbar-title")).toHaveText(heading!);
    await settleCalendarLayout(page);
    const after = await slots.evaluate(
      (element) => element.closest(".fc-scroller")!.scrollTop,
    );
    expect(Math.abs(after - before)).toBeLessThan(2);
    await expect(
      page.locator(".fc-event").filter({ hasText: "Visible after save" }),
    ).toHaveCount(0);
    expect(
      (await (await page.request.get("/api/v1/tasks")).json()).items,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: "Visible after save" }),
      ]),
    );
  });
});

test("calendar fits desktop and keeps its scroll when creating a draft; sidebar can collapse", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.locator(".idle-panel")).toHaveCount(0);
  const fits = async () => {
    const size = await page.evaluate(() => ({
      height: document.documentElement.scrollHeight,
      viewport: innerHeight,
    }));
    expect(size.height).toBeLessThanOrEqual(size.viewport);
    const workspace = await page.locator(".workspace").evaluate((node) => ({
      scroll: node.scrollHeight,
      client: node.clientHeight,
    }));
    expect(workspace.scroll).toBeLessThanOrEqual(workspace.client + 1);
  };
  await fits();
  const beforeWidth = (await page.locator(".calendar-card").boundingBox())!
    .width;
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toHaveAttribute("aria-expanded", "false");
  expect(
    (await page.locator(".calendar-card").boundingBox())!.width,
  ).toBeGreaterThan(beforeWidth);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  const row = page.locator('.fc-timegrid-slot[data-time="10:00:00"]').last();
  await row.scrollIntoViewIfNeeded();
  const readScroll = () =>
    page
      .locator(".fc-scroller")
      .evaluateAll((nodes) => Math.max(...nodes.map((node) => node.scrollTop)));
  const before = await readScroll();
  const column = (await page
    .locator(".fc-timegrid-col.fc-day-today")
    .boundingBox())!;
  const box = (await row.boundingBox())!;
  await page.mouse.click(column.x + column.width / 2, box.y + 4);
  await expect(page.getByLabel("Task title")).toBeVisible();
  await expect(page.locator(".fc-event-draft")).toBeVisible();
  expect(Math.abs((await readScroll()) - before)).toBeLessThan(2);
  await fits();
  const submit = await page
    .getByRole("button", { name: "Create task", exact: true })
    .boundingBox();
  expect(submit!.y + submit!.height).toBeLessThanOrEqual(768);
  await page.screenshot({
    path: test.info().outputPath("calendar-compact-editor.png"),
  });
  await page.getByLabel("Task title").fill("Stay in place");
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(page.getByLabel("Task title")).toBeHidden();
  expect(Math.abs((await readScroll()) - before)).toBeLessThan(2);
  await fits();
  await page.screenshot({
    path: test.info().outputPath("calendar-compact.png"),
  });
  const event = page.locator(".fc-event").filter({ hasText: "Stay in place" });
  await event.click();
  await page
    .getByRole("button", { name: "Mark complete", exact: true })
    .click();
  await expect(event).toHaveClass(/event-complete/);
  await expect(event.locator(".event-done")).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("calendar-completed.png"),
  });
});

test("draft drag and resize update the editor without creating a task", async ({
  page,
  auth,
}) => {
  const { today: date } = auth;
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await page.getByRole("button", { name: "New task", exact: true }).click();
  await page.getByLabel("Task title").fill("Movable draft");
  await page.getByLabel("Scheduled date").fill(date);
  await page.getByLabel("Start time", { exact: true }).fill("09:00");
  await page.getByLabel("End time", { exact: true }).fill("10:00");
  const event = page.locator(".fc-event-draft");
  await expect(event).toHaveClass(/fc-event-draggable/);
  await dragMinutes(page, "Movable draft", 60);
  await expect(page.getByLabel("Start time", { exact: true })).toHaveValue(
    "10:00",
  );
  await expect(page.getByLabel("End time", { exact: true })).toHaveValue(
    "11:00",
  );
  await event.hover();
  const edge = (await event.locator(".fc-event-resizer-end").boundingBox())!;
  const slot = (await page
    .locator('.fc-timegrid-slot[data-time="10:00:00"]')
    .last()
    .boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    edge.x + edge.width / 2,
    edge.y + edge.height / 2 + slot.height,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect(page.getByLabel("End time", { exact: true })).toHaveValue(
    "11:30",
  );
  expect(
    (await (await page.request.get("/api/v1/tasks")).json()).items,
  ).toHaveLength(0);
  await page.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(event).toHaveCount(0);
  const tasks = (await (await page.request.get("/api/v1/tasks")).json()).items;
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ startTime: "10:00", endTime: "11:30" });
});

test("repeating drag asks for scope; cancel, one and following preserve occurrence details", async ({
  page,
  auth,
}) => {
  const { today: date, send } = auth;
  const tomorrow = new Date(date + "T12:00:00Z");
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const end = tomorrow.toISOString().slice(0, 10);
  await send("/series", {
    task: {
      title: "Drag repeating",
      scheduledDate: date,
      startTime: "09:00",
      endTime: "10:00",
    },
    cadence: "daily",
    intervalDays: 1,
    endDate: end,
  });
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const to = tomorrow.toISOString().slice(0, 10);
  const items = (
    await (
      await page.request.get(`/api/v1/calendar?from=${date}&to=${to}`)
    ).json()
  ).tasks;
  const first = items.find(
    (t: { scheduledDate: string }) => t.scheduledDate === date,
  );
  const second = items.find(
    (t: { scheduledDate: string }) => t.scheduledDate === end,
  );
  await send(
    `/tasks/${second.id}`,
    {
      title: "Own title",
      description: "Own notes",
      expectedRevision: second.revision,
    },
    "PATCH",
  );
  await page.reload();
  const dialog = page.getByRole("dialog", {
    name: "Reschedule repeating task",
  });
  const read = async (id: string) =>
    await (await page.request.get(`/api/v1/tasks/${id}`)).json();
  await dragMinutes(page, "Drag repeating", 60);
  await expect(dialog).toBeVisible();
  expect((await read(first.id)).startTime).toBe("09:00");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect((await read(first.id)).startTime).toBe("09:00");
  await dragMinutes(page, "Drag repeating", 60);
  await dialog
    .getByRole("button", { name: "This occurrence", exact: true })
    .click();
  await expect.poll(async () => (await read(first.id)).startTime).toBe("10:00");
  expect((await read(second.id)).startTime).toBe("09:00");
  await expect(
    page.locator(".fc-timegrid-event").filter({ hasText: "Drag repeating" }),
  ).toContainText("10:00");
  await dragMinutes(page, "Drag repeating", 60);
  await dialog
    .getByRole("button", { name: "This and following", exact: true })
    .click();
  await expect.poll(async () => (await read(first.id)).startTime).toBe("11:00");
  expect(await read(second.id)).toMatchObject({
    title: "Own title",
    description: "Own notes",
    startTime: "11:00",
    endTime: "12:00",
  });
});

test("completed calendar titles retain their strike-through after CSS scoping", async ({
  page,
  auth,
}) => {
  const { today: date, send } = auth;
  const task = await send("/tasks", {
    title: "Completed style regression",
    scheduledDate: date,
    startTime: "09:00",
    endTime: "10:00",
  });
  await send(`/tasks/${task.id}/completion`, {
    complete: true,
    expectedRevision: task.revision,
  });
  await page.reload();
  const title = page
    .locator(".fc .event-complete .event-title")
    .filter({ hasText: "Completed style regression" });
  await expect(title).toBeVisible();
  await expect(title).toHaveCSS("text-decoration-line", "line-through");
});

test("overlapping calendar tasks keep time and recurrence separate", async ({
  page,
  auth,
}) => {
  const { today: date, send } = auth;
  const title = "Recurring focus layout";
  await send("/series", {
    task: {
      title,
      scheduledDate: date,
      startTime: "09:00",
      endTime: "11:00",
      estimatedPomodoros: 2,
    },
    cadence: "daily",
    intervalDays: 1,
  });
  await send("/tasks", {
    title: "Overlapping task",
    scheduledDate: date,
    startTime: "10:00",
    endTime: "11:00",
  });
  await page.reload();
  const card = page
    .locator(".fc-day-today .fc-timegrid-event")
    .filter({ hasText: title });
  const time = card.locator(".focus-card-time");
  const repeat = card.locator(".event-repeat");
  await expect(time).toBeVisible();
  await expect(repeat).toBeVisible();
  await expect(repeat.locator("span")).toBeHidden();
  const fits = async () => {
    const timeBox = (await time.boundingBox())!;
    const repeatBox = (await repeat.boundingBox())!;
    const cardBox = (await card.boundingBox())!;
    expect(timeBox.width).toBeGreaterThan(0);
    expect(timeBox.x + timeBox.width).toBeLessThanOrEqual(repeatBox.x + 1);
    expect(repeatBox.x + repeatBox.width).toBeLessThanOrEqual(
      cardBox.x + cardBox.width + 1,
    );
  };
  await fits();
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await expect(repeat.locator("span")).toBeVisible();
  await expect(card.locator(".focus-card-focus-label")).toBeVisible();
  await fits();
});

test("calendar footer opens the floating backlog and today’s summary opens day details", async ({
  page,
  auth,
}) => {
  for (let i = 1; i <= 5; i++) {
    await auth.send("/tasks", {
      title: `Untimed item ${i}`,
      scheduledDate: auth.today,
    });
  }
  await page.reload();
  await expect(page.getByLabel("Search tasks")).toHaveCount(0);
  await expect(page.locator(".progress-hero")).toContainText("0 of 5");
  await expect(page.locator(".progress-legend")).toContainText(
    "No plan / future",
  );
  const cell = page.locator(".fc-timegrid .fc-daygrid-day.fc-day-today");
  await expect(
    cell.locator(".fc-daygrid-event:visible .event-title"),
  ).toHaveCount(3);
  const more = cell.locator(".fc-daygrid-more-link");
  await expect(more).toHaveText("+2 more");
  await expect(more).toHaveAttribute("title", "Show 2 more events");
  await expect(cell.locator(".fc-daygrid-event")).toHaveCount(4);
  await more.press("Enter");
  await expect(
    page.locator(".fc-more-popover .fc-event .event-title"),
  ).toHaveCount(5);
  await expect(
    page
      .locator(".fc-more-popover")
      .getByRole("button", { name: /Start focus for Untimed item 5/ }),
  ).toBeVisible();
  await page.locator(".fc-popover-close").click();
  await expect(more).toHaveText("+2 more");
  await expect(cell.locator(".fc-daygrid-event")).toHaveCount(4);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (const view of ["Month", "Day", "Week"]) {
      await page.getByRole("button", { name: view, exact: true }).click();
      await page.getByRole("button", { name: /^View day/ }).click();
      await expect(page.locator(".day-detail")).toContainText("0 of 5");
      await page.getByRole("button", { name: "Close day details" }).click();
    }
    const calendar = page.locator(".calendar-card");
    const before = await calendar.boundingBox();
    const list = page.locator(".unscheduled-section");
    await list.locator("summary").click();
    await expect(list.getByRole("button", { name: "View all" })).toBeVisible();
    expect((await list.boundingBox())!.width).toBeCloseTo(before!.width, 0);
    expect(await calendar.boundingBox()).toEqual(before);
    await list.locator("summary").click();
    await expect(list.getByRole("button", { name: "View all" })).toBeHidden();
  }
  await page.setViewportSize({ width: 1440, height: 1600 });
  const titles = Array.from({ length: 8 }, (_, i) => `Untimed item ${i + 1}`);
  for (const title of titles.slice(5))
    await auth.send("/tasks", { title, scheduledDate: auth.today });
  await page.reload();
  await test.step("week overflow keeps the grid small when dragging to another date", async () => {
    const popup = page.locator(".fc-more-popover");
    const rows = popup.locator(".fc-event .event-title");
    await more.press("Enter");
    await expect(rows).toHaveText(titles);
    await expect(cell.locator(".fc-event")).toHaveCount(4);
    await expect(more).toHaveText("+5 more");
    const other = page.locator(
      ".fc-timegrid .fc-daygrid-day:not(.fc-day-today)",
    );
    const target =
      (await cell.boundingBox())!.x > 720 ? other.first() : other.last();
    await rows.last().dragTo(target);
    await expect(target.locator(".event-title")).toHaveText("Untimed item 8");
    await expect(more).toHaveText("+4 more");
    if (await popup.isVisible())
      await page.locator(".fc-popover-close").click();
    await more.click();
    await expect(rows).toHaveText(titles.slice(0, 7));
  });
  await test.step("return an overflow task to the backlog", async () => {
    const last = page.locator(".fc-more-popover .event-title").last();
    await expect(last).toHaveText("Untimed item 7");
    const list = page.locator(".unscheduled-section");
    await last.hover();
    await page.mouse.down();
    const summary = (await list.locator("summary").boundingBox())!;
    await page.mouse.move(
      summary.x + summary.width / 2,
      summary.y + summary.height / 2,
      { steps: 12 },
    );
    await expect(list).toHaveAttribute("open", "");
    await list.getByRole("button", { name: /Capture a task/ }).hover();
    await expect(list.locator("[data-drop-preview]")).toHaveAttribute(
      "data-drop-preview",
      "Untimed item 7",
    );
    await page.mouse.up();
    await expect(list.locator(".task-open strong")).toHaveText([
      "Untimed item 7",
    ]);
    await expect(more).toHaveText("+3 more");
  });
  await test.step("open details and Focus from the remaining overflow rows", async () => {
    await page.reload();
    await more.click();
    const popup = page.locator(".fc-more-popover");
    await expect(popup.locator(".event-title")).toHaveText(titles.slice(0, 6));
    await popup
      .getByRole("button", { name: /^Untimed item 6, .* priority/ })
      .press("Enter");
    await expect(
      page
        .getByRole("complementary", { name: "Task details" })
        .getByRole("heading", { name: "Untimed item 6" }),
    ).toBeVisible();
    await page.reload();
    await more.click();
    await popup
      .getByRole("button", { name: /Start focus for Untimed item 5/ })
      .press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Focus timer", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("complementary", { name: "Task details" }),
    ).toHaveCount(0);
  });
});

test("dense month keeps its hidden count on resize and opens the last task", async ({
  page,
  auth,
}) => {
  const titles = Array.from(
    { length: 24 },
    (_, i) => "Month row " + String(i + 1).padStart(2, "0"),
  );
  for (const title of titles.slice().reverse())
    await auth.send("/tasks", {
      title,
      scheduledDate: auth.today,
      ...(title === titles[0] ? { estimatedPomodoros: 2 } : {}),
    });
  await page.reload();
  await expect(
    page.locator(".fc-timegrid .fc-day-today .fc-more-link"),
  ).toBeVisible();
  const ranges: string[] = [];
  const recordRange = (request: { url(): string }) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/calendar") ranges.push(url.search);
  };
  page.on("request", recordRange);
  await page.getByRole("button", { name: "Month", exact: true }).click();
  const today = page.locator(
    ".fc-dayGridMonth-view .fc-daygrid-day.fc-day-today",
  );
  const more = today.locator(".fc-daygrid-more-link");
  for (const height of [850, 1600]) {
    await page.setViewportSize({ width: 1440, height });
    await settleCalendarLayout(page);
    await expect
      .poll(async () => {
        const count = await today.locator(".fc-daygrid-event:visible").count();
        const label = await more.textContent();
        return count + Number(label?.match(/\d+/)?.[0]);
      })
      .toBe(titles.length);
    // The first task has focus clocks. Every row must fit the same slot,
    // including the slot FullCalendar reserves for the overflow link.
    const layout = await today.evaluate((cell) => {
      const rows = Array.from(
        cell.querySelectorAll(".fc-daygrid-event-harness"),
      ).filter((row) => getComputedStyle(row).visibility === "visible");
      const heights = rows.map((row) => row.getBoundingClientRect().height);
      const space =
        cell.getBoundingClientRect().bottom -
        cell.querySelector(".fc-daygrid-day-events")!.getBoundingClientRect()
          .top;
      return {
        sizes: new Set(heights).size,
        visible: rows.length,
        slots: Math.floor(space / heights[0]!),
      };
    });
    expect(layout.sizes).toBe(1);
    expect(layout.visible + 1).toBe(layout.slots);
  }
  page.off("request", recordRange);
  expect(ranges).toHaveLength(1);
  const monthRange = new URLSearchParams(ranges[0]);
  const cells = page.locator(
    ".fc-dayGridMonth-view .fc-daygrid-day[data-date]",
  );
  expect(monthRange.get("from")).toBe(
    await cells.first().getAttribute("data-date"),
  );
  const last = new Date((await cells.last().getAttribute("data-date"))!);
  last.setUTCDate(last.getUTCDate() + 1);
  expect(monthRange.get("to")).toBe(last.toISOString().slice(0, 10));
  const gridRows = await today.locator(".fc-event").count();
  await more.click();
  const entries = page.locator(".fc-more-popover .event-title");
  await expect(entries).toHaveText(titles);
  await expect(today.locator(".fc-event")).toHaveCount(gridRows);
  await entries.last().click();
  await expect(
    page
      .getByRole("complementary", { name: "Task details" })
      .getByRole("heading", { name: "Month row 24" }),
  ).toBeVisible();
  await test.step("mixed month overflow keeps timed tasks after the untimed rows", async () => {
    await auth.send("/tasks", {
      title: "Appointment",
      scheduledDate: auth.today,
      startTime: "12:00",
      endTime: "12:30",
    });
    await page.setViewportSize({ width: 1440, height: 850 });
    await page.reload();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    const link = today.locator(".fc-more-link");
    await expect(link).toBeVisible();
    await settleCalendarLayout(page);
    const count = await today.locator(".fc-event").count();
    expect(count).toBeLessThan(titles.length + 1);
    await link.click();
    await expect(page.locator(".fc-more-popover .event-title")).toHaveText([
      ...titles,
      "Appointment",
    ]);
    await page.locator(".fc-popover-close").click();
    await expect(today.locator(".fc-event")).toHaveCount(count);
  });
});

test("drag tasks both ways between Without a date and the calendar, and reorder with the grip", async ({
  page,
  auth,
}) => {
  const endpoint = (id: string) =>
    page.request.get(`/api/v1/tasks/${id}`).then((r) => r.json());
  const first = await auth.send("/tasks", { title: "Plan outline" });
  const second = await auth.send("/tasks", { title: "Write outline" });
  const finished = await auth.send("/tasks", { title: "Finished outline" });
  await auth.send(`/tasks/${finished.id}/completion`, {
    complete: true,
    expectedRevision: finished.revision,
  });
  await page.reload();
  const list = page.locator(".unscheduled-section");
  await list.locator("summary").click();
  await expect(list.locator(".task-row")).toHaveCount(2);
  await expect(list.locator("summary")).toContainText("2");

  const titles = list.locator(".task-open strong");
  const before = await titles.allTextContents();
  const grip = list.getByRole("button", {
    name: `Reorder ${before[0]}`,
    exact: true,
  });
  const from = (await grip.boundingBox())!;
  const to = (await titles.nth(1).boundingBox())!;
  const x = from.x + from.width / 2;
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, to.y + to.height / 2, { steps: 8 });
  await expect(list).toHaveCSS("opacity", "1");
  await page.mouse.up();
  await expect(titles).toHaveText([...before].reverse());
  await expect(list).toHaveCSS("opacity", "1");
  expect((await endpoint(second.id)).scheduledDate).toBeNull();
  await page.reload();
  await list.locator("summary").click();
  await expect(titles).toHaveText([...before].reverse());
  await grip.press("ArrowUp");
  await expect(titles).toHaveText(before);

  const title = list.getByRole("button", { name: /^Plan outline/ });
  const origin = (await title.boundingBox())!;
  const startX = origin.x + origin.width / 2;
  const startY = origin.y + origin.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 24, startY - 24, { steps: 4 });
  await expect(list).toHaveCSS("opacity", "0");
  const slot = (await page
    .locator(".fc-timegrid .fc-daygrid-day.fc-day-today")
    .boundingBox())!;
  await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(list).toHaveCSS("opacity", "1");
  await expect
    .poll(async () => (await endpoint(first.id)).scheduledDate)
    .toBe(auth.today);
  expect((await endpoint(first.id)).startTime).toBeNull();
  const event = page.locator(".fc-event").filter({ hasText: "Plan outline" });
  await list.locator("summary").click();
  const center = async (locator: typeof list) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const moveTo = async (locator: typeof list) => {
    const { x, y } = await center(locator);
    await page.mouse.move(x, y, { steps: 12 });
  };
  await moveTo(event);
  await page.mouse.down();
  await moveTo(list.locator("summary"));
  await expect(list).toHaveAttribute("open", "");
  const row = list.getByRole("button", { name: /^Write outline/ });
  await moveTo(row);
  const preview = list.locator("[data-drop-preview]");
  await expect(preview).toHaveAttribute("data-drop-preview", "Plan outline");
  expect((await endpoint(first.id)).scheduledDate).toBe(auth.today);
  await moveTo(list.locator(".list-toolbar p"));
  await expect(preview).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".fc-event-dragging")).toHaveCount(0);
  await expect(event).toBeVisible();
  expect((await endpoint(first.id)).scheduledDate).toBe(auth.today);
  await moveTo(event);
  await page.mouse.down();
  await moveTo(row);
  await expect(preview).toBeVisible();
  await page.mouse.up();
  await expect(titles).toContainText(["Plan outline"]);
  await expect(event).toHaveCount(0);
  await expect(preview).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(event).toBeVisible();
  await row.dragTo(page.locator(".fc-timegrid .fc-daygrid-day.fc-day-today"));
  const emptyFrame = list.getByRole("button", { name: /Capture a task/ });
  await expect(emptyFrame).toBeVisible();
  await moveTo(event);
  await page.mouse.down();
  await moveTo(emptyFrame);
  await expect(preview).toHaveAttribute("data-drop-preview", "Plan outline");
  await page.mouse.up();
  await expect(titles).toHaveText(["Plan outline"]);
  await list.getByRole("button", { name: "View all" }).click();
  await expect(
    page.locator(".task-open").filter({ hasText: "Finished outline" }),
  ).toBeVisible();
});

test("insert a calendar task between backlog rows at the preview position", async ({
  page,
  auth,
}) => {
  const tasks = [];
  for (let i = 0; i < 22; i++) {
    tasks.push(await auth.send("/tasks", { title: `Draft ${i + 1}` }));
  }
  // The last UUID falls outside the backlog's first API page when returned.
  const source = tasks.sort((a, b) => a.id.localeCompare(b.id)).pop()!;
  await auth.send(`/tasks/${source.id}/schedule`, {
    scheduledDate: auth.today,
    startTime: null,
    endTime: null,
    expectedRevision: source.revision,
  });
  await page.reload();
  const list = page.locator(".unscheduled-section");
  await list.locator("summary").click();
  const rows = list.locator("[data-task-order-id]");
  const titles = rows.locator(".task-open strong");
  await expect(titles).toHaveCount(20);
  const original = await titles.allTextContents();
  const event = page.locator(".fc-event").filter({ hasText: source.title });
  const start = (await event.boundingBox())!;
  const first = (await rows.first().boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    first.x + first.width / 2,
    first.y + first.height * 0.75,
    { steps: 1 },
  );
  // The drag first crosses FullCalendar's movement threshold.
  await page.mouse.move(
    first.x + first.width / 2 + 1,
    first.y + first.height * 0.75,
  );
  const preview = list.locator("[data-drop-preview]");
  await expect(preview).toHaveText(source.title);
  await rows.evaluateAll((elements) =>
    Promise.all(
      elements.flatMap((el) =>
        el
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished),
      ),
    ).then(() => undefined),
  );
  const third = (await rows.nth(2).boundingBox())!;
  const rowAnimations = page.waitForFunction(() =>
    Array.from(document.querySelectorAll("[data-task-order-id] > *")).some(
      (element) =>
        element
          .getAnimations()
          .some((animation) => animation.playState === "running"),
    ),
  );
  await page.mouse.move(
    third.x + third.width / 2,
    third.y + third.height * 0.75,
  );
  await expect(preview).toHaveAttribute(
    "data-before-task",
    (await rows.nth(3).getAttribute("data-task-order-id"))!,
  );
  await rowAnimations;
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.mouse.move(
    first.x + first.width / 2,
    first.y + first.height * 0.75,
  );
  await expect(preview).toHaveAttribute(
    "data-before-task",
    (await rows.nth(1).getAttribute("data-task-order-id"))!,
  );
  expect(
    await rows.evaluateAll(
      (elements) =>
        elements.flatMap((el) => el.getAnimations({ subtree: true })).length,
    ),
  ).toBe(0);
  const expected = [original[0]!, source.title, ...original.slice(1)];
  const displayed = list.locator(".task-open strong, [data-drop-preview]");
  await expect(displayed).toHaveText(expected);
  const gap = (await preview.boundingBox())!;
  const above = (await rows.first().boundingBox())!;
  const below = (await rows.nth(1).boundingBox())!;
  expect(above.y + above.height).toBeLessThanOrEqual(gap.y + 1);
  expect(gap.y + gap.height).toBeLessThanOrEqual(below.y + 1);
  await page.mouse.move(gap.x + gap.width / 2, gap.y + gap.height / 2);
  await page.mouse.up();
  await expect(titles).toHaveText(expected);
  await page.reload();
  await list.locator("summary").click();
  await expect(titles).toHaveText(expected);
});

test("open a task from the backlog and calendar with a single activation", async ({
  page,
  auth,
}) => {
  const backlog = await auth.send("/tasks", { title: "Backlog details" });
  const scheduled = await auth.send("/tasks", {
    title: "Calendar details",
    scheduledDate: auth.today,
  });
  await page.reload();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/focus"))
      requests.push(new URL(request.url()).pathname);
  });
  const list = page.locator(".unscheduled-section");
  await list.locator("summary").click();
  await list.getByRole("button", { name: /^Backlog details/ }).click();
  const panel = page.getByRole("complementary", { name: "Task details" });
  await expect(
    panel.getByRole("heading", { name: "Backlog details" }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Close details" }).click();
  const event = page
    .locator(".fc-event")
    .filter({ hasText: "Calendar details" });
  await event.click();
  await expect(
    panel.getByRole("heading", { name: "Calendar details" }),
  ).toBeVisible();
  expect(
    requests.filter((path) => path.endsWith(`/${backlog.id}/focus`)),
  ).toHaveLength(1);
  await expect
    .poll(
      () =>
        requests.filter((path) => path.endsWith(`/${scheduled.id}/focus`))
          .length,
    )
    .toBe(1);
  await panel.getByRole("button", { name: "Close details" }).click();
  await event.press("Enter");
  await expect(
    panel.getByRole("heading", { name: "Calendar details" }),
  ).toBeVisible();
});
