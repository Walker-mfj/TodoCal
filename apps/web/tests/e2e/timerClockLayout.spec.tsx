import { test, expect } from "@playwright/test";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutComponent, layoutStyles } from "./layoutStyles";

test("focus settlement spinner respects reduced motion", async ({ page }) => {
  const { TimerClock } = await layoutComponent<
    typeof import("../../src/features/focus/components/TimerPanel/TimerClock")
  >("/apps/web/src/features/focus/components/TimerPanel/TimerClock.tsx");
  const markup = renderToStaticMarkup(
    <TimerClock
      seconds={0}
      ratio={1}
      active={
        { status: "running" } as NonNullable<
          Parameters<typeof TimerClock>[0]["active"]
        >
      }
      connected
      settlementPending
    />,
  );
  await page.setContent(
    `<html><head><style>${layoutStyles("src/features/focus/components/TimerPanel/TimerClock.module.css", "../../packages/ui/src/components/LoadingIndicator/index.module.css")}</style></head><body>${markup}</body></html>`,
  );
  const spinner = page.locator(".focus-clock small svg");
  await expect(page.locator(".focus-clock small")).toHaveText(
    "Confirming completion…",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(spinner).toHaveCSS("animation-name", "none");
});
