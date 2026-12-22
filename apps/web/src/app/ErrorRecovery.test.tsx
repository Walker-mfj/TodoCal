import { fireEvent, render, screen } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { ErrorRecovery } from "./ErrorRecovery";
it("keeps offline tabs open and offers only manual chunk recovery once online", () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const reset = vi.fn();
  render(
    <ErrorRecovery
      error={new Error("Failed to load chunk /_next/static/chunks/a.js")}
      reset={reset}
    />,
  );
  expect(screen.getByText(/offline/)).toBeVisible();
  expect(screen.queryByText(/Reload TodoCal/)).toBeNull();
  online.mockReturnValue(true);
  fireEvent(window, new Event("online"));
  expect(screen.getByText(/Save any open drafts/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Reload TodoCal" })).toBeVisible();
  expect(reset).not.toHaveBeenCalled();
  online.mockRestore();
});
