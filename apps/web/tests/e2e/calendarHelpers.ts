import { expect, type Page } from "@playwright/test";

export async function selectCalendarSlot(page: Page, time: string) {
  // The grid mounts before its initial data arrives; selection is disabled then.
  const calendar = page.locator(".calendar-wrap");
  await expect(calendar).toBeVisible();
  await expect(calendar).not.toHaveAttribute("aria-busy", "true");
  const row = page.locator(`.fc-timegrid-slot[data-time="${time}:00"]`).last();
  await row.scrollIntoViewIfNeeded();
  const column = (await page
    .locator(".fc-timegrid-col.fc-day-today")
    .boundingBox())!;
  const box = (await row.boundingBox())!;
  await page.mouse.click(column.x + column.width / 2, box.y + 4);
}

export async function settleCalendarLayout(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
      ),
  );
}
