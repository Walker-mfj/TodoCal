import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TimezoneGate } from "./timezoneGate";
const state = vi.hoisted(() => ({
  session: {
    user: { id: "recovery" },
    settings: { timezone: "America/Coyhaique" },
  },
  logout: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../features/auth", () => ({ useSession: () => state }));
vi.mock("../../../features/settings", () => ({
  SettingsForm: () => <h2>Settings</h2>,
}));
afterEach(() => {
  vi.restoreAllMocks();
  state.session.settings.timezone = "America/Coyhaique";
});
function oldBrowser() {
  const original = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    function (locales, options) {
      if (options?.timeZone === "America/Coyhaique")
        throw new RangeError("Unsupported");
      return new original(locales, options);
    },
  );
}
it("keeps Settings and sign out accessible without mounting the workspace", async () => {
  oldBrowser();
  const mounted = vi.fn();
  function Workspace() {
    mounted();
    return <p>Calendar workspace</p>;
  }
  const view = render(
    <TimezoneGate>
      <Workspace />
    </TimezoneGate>,
  );
  expect(mounted).not.toHaveBeenCalled();
  expect(screen.getByText(/Update your browser/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Settings" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  expect(state.logout).toHaveBeenCalled();
  state.session.settings.timezone = "Asia/Tokyo";
  view.rerender(
    <TimezoneGate>
      <Workspace />
    </TimezoneGate>,
  );
  expect(screen.getByText("Calendar workspace")).toBeVisible();
});
it("shows sign out errors and keeps recovery available", async () => {
  oldBrowser();
  state.logout.mockRejectedValueOnce(new Error("Offline"));
  render(
    <TimezoneGate>
      <p>Calendar workspace</p>
    </TimezoneGate>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Offline"),
  );
  expect(screen.getByRole("heading", { name: "Settings" })).toBeVisible();
});
