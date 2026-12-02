import { test, expect } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutComponent, layoutStyles } from "./layoutStyles";

test("recurrence dialog fits mobile/desktop in both themes", async ({
  page,
}) => {
  const { ScheduleScopeDialog } = await layoutComponent<
    typeof import("../../src/features/calendar/components/scheduleScopeDialog/scheduleScopeDialog")
  >(
    "/src/features/calendar/components/scheduleScopeDialog/scheduleScopeDialog.tsx",
  );
  for (const mode of ["light", "dark"]) {
    for (const width of [390, 1024]) {
      await test.step(`${mode} ${width}px`, async () => {
        await page.setViewportSize({ width, height: 800 });
        const markup = renderToStaticMarkup(
          <ScheduleScopeDialog
            busy={false}
            error=""
            allAvailable={true}
            onCancel={() => {}}
            onChoose={async () => {}}
          />,
        );
        await page.setContent(
          `<html data-mode="${mode}"><head><style>${layoutStyles("src/shared/components/dialog/dialog.module.css", "src/shared/components/dialogHeading/dialogHeading.module.css")}</style></head><body>${markup}</body></html>`,
        );
        await page
          .locator("dialog")
          .evaluate((dialog: HTMLDialogElement) => dialog.showModal());
        const dialog = page.getByRole("dialog", {
          name: "Reschedule repeating task",
        });
        const bounds = (await dialog.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
        expect(
          await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await expect(
          dialog.getByRole("button", { name: "This occurrence", exact: true }),
        ).toBeVisible();
        await expect(
          dialog.getByRole("button", { name: "This and following", exact: true }),
        ).toBeVisible();
      });
    }
  }
});
