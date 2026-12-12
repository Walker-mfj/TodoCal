import { expect, test } from "./fixtures";
import { settleCalendarLayout } from "./calendarHelpers";

test("calendar navigation keeps the manually selected hour", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 720 });
  const slots = page.locator(".fc-timegrid-slots");
  await expect(slots).toBeVisible();
  await settleCalendarLayout(page);
  const top = await slots.evaluate((el) => {
    const scroller = el.closest(".fc-scroller")!;
    scroller.scrollTop = scroller.scrollTop > 260 ? 140 : 420;
    return scroller.scrollTop;
  });
  for (const name of ["Next", "Previous", "Next", "Today", "Day", "Week"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator(".calendar-wrap")).not.toHaveAttribute(
      "aria-busy",
      "true",
    );
    await settleCalendarLayout(page);
    expect(
      await slots.evaluate((el) => el.closest(".fc-scroller")!.scrollTop),
      name,
    ).toBeCloseTo(top, 0);
  }
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await settleCalendarLayout(page);
  expect(
    await slots.evaluate((el) => el.closest(".fc-scroller")!.scrollTop),
  ).toBeCloseTo(top, 0);
  await page.locator(".unscheduled-section summary").click();
  await settleCalendarLayout(page);
  expect(
    await slots.evaluate((el) => el.closest(".fc-scroller")!.scrollTop),
  ).toBeCloseTo(top, 0);
});

test("task editor keeps the current field in place when revealing options", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 720 });
  await page
    .getByRole("button", { name: "New task", exact: true })
    .first()
    .click();
  const scroller = page.locator(".task-editor .editor-fields");
  const repeat = page.getByLabel("Repeat", { exact: true });
  const focus = page.getByLabel("Plan focus", { exact: true });
  for (const action of ["focus on", "focus off", "repeat"]) {
    const control = action === "repeat" ? repeat : focus;
    await control.scrollIntoViewIfNeeded();
    await settleCalendarLayout(page);
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(0);
    if (action === "repeat") await repeat.selectOption("interval");
    else await focus.click();
    await settleCalendarLayout(page);
    const actual = await scroller.evaluate((el) => ({
      top: el.scrollTop,
      max: el.scrollHeight - el.clientHeight,
    }));
    expect(
      Math.abs(actual.top - Math.min(before, actual.max)),
      action,
    ).toBeLessThan(2);
  }
});
