import { test, expect } from "./fixtures";
import { DateTime } from "luxon";

test.use({ timezoneId: "America/New_York" });

test("indicator follows account wall time, navigation and wake from sleep", async ({
  page,
  auth,
}) => {
  const settings = await (await page.request.get("/api/v1/settings")).json();
  await auth.send(
    "/settings",
    { timezone: "Asia/Tokyo", expectedRevision: settings.revision },
    "PATCH",
  );
  // Use a past local date so the simulated browser time cannot expire the
  // real session. Reload the actual Next.js app with the account timezone.
  const initial = DateTime.now()
    .setZone("Asia/Tokyo")
    .minus({ days: 1 })
    .set({ hour: 10, minute: 15, second: 0, millisecond: 0 });
  const date = initial.toISODate();
  await page.clock.install({ time: initial.toJSDate() });
  await page.reload();
  const column = page.locator(`.fc-timegrid-col[data-date="${date}"]`);
  const line = column.locator(".fc-timegrid-now-indicator-line");
  await expect(column).toHaveClass(/fc-day-today/);
  await line.scrollIntoViewIfNeeded();
  await expect(line).toBeVisible();

  async function expectTime(time: string, fraction = 0) {
    await expect
      .poll(async () => {
        const slot = await page
          .locator(`.fc-timegrid-slot-lane[data-time="${time}"]`)
          .boundingBox();
        const mark = await line.boundingBox();
        if (!slot || !mark) return Infinity;
        return Math.abs(mark.y - (slot.y + slot.height * fraction));
      })
      .toBeLessThan(3);
  }

  await expectTime("10:00:00", 0.5);
  await page.clock.runFor(15 * 60_000);
  await expectTime("10:30:00");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.locator(".fc-timegrid-now-indicator-line")).toHaveCount(0);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(line).toBeVisible();
  await page.clock.setSystemTime(
    initial.set({ hour: 14, minute: 45 }).toJSDate(),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expectTime("14:30:00", 0.5);
});

test("automatic scroll follows clock boundaries and viewport height", async ({
  page,
  auth,
}) => {
  test.setTimeout(180_000);
  const settings = await (await page.request.get("/api/v1/settings")).json();
  await auth.send(
    "/settings",
    { timezone: "Asia/Ho_Chi_Minh", expectedRevision: settings.revision },
    "PATCH",
  );
  const date = DateTime.now().setZone("Asia/Ho_Chi_Minh").minus({ days: 1 });
  for (const height of [700, 1000, 1400]) {
    await page.setViewportSize({ width: 1440, height });
    for (const time of [
      "06:30",
      "06:59",
      "07:00",
      "07:01",
      "12:00",
      "18:59",
      "19:00",
      "19:01",
    ]) {
      const hour = Number(time.slice(0, 2));
      const minute = Number(time.slice(3));
      await page.clock.setFixedTime(
        date.set({ hour, minute, second: 0, millisecond: 0 }).toJSDate(),
      );
      await page.reload();
      await expect(page.locator(".fc")).toBeVisible();
      await expect(page.locator(".calendar-wrap")).not.toHaveAttribute(
        "aria-busy",
        "true",
      );
      for (const mode of ["Week", "Day"]) {
        await test.step(`${mode} ${time}, viewport ${height}`, async () => {
          await page.getByRole("button", { name: mode, exact: true }).click();
          await expect(
            page.locator(
              mode === "Week"
                ? ".fc-timeGridWeek-view"
                : ".fc-timeGridDay-view",
            ),
          ).toBeVisible();
          await expect
            .poll(async () =>
              page.locator(".fc-timegrid-slots").evaluate(
                (slots, clock) => {
                  const scroller = slots.closest(".fc-scroller") as HTMLElement;
                  const scale = (slots as HTMLElement).offsetHeight / 86400;
                  const visible = scroller.clientHeight / scale;
                  const seconds = clock.hour * 3600 + clock.minute * 60;
                  const target =
                    clock.hour >= 7 && clock.hour < 19
                      ? Math.max(25200, seconds + 3600 - visible)
                      : seconds - 3600;
                  const expected =
                    Math.max(0, Math.min(target, 86400 - visible)) * scale;
                  return Math.abs(scroller.scrollTop - expected);
                },
                { hour, minute },
              ),
            )
            .toBeLessThan(2);
          const line = await page
            .locator(".fc-timegrid-now-indicator-line")
            .boundingBox();
          const viewport = await page
            .locator(".fc-timegrid-slots")
            .evaluate((el) => {
              const box = el.closest(".fc-scroller")!.getBoundingClientRect();
              return { top: box.top, bottom: box.bottom };
            });
          expect(line).not.toBeNull();
          expect(line!.y).toBeGreaterThanOrEqual(viewport.top - 2);
          expect(line!.y).toBeLessThanOrEqual(viewport.bottom + 2);
        });
      }
    }
  }
});
