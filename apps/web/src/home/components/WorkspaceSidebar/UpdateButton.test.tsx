import { render, screen, fireEvent, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppDialogProvider } from "../../../shared/components/AppDialog";
import { QueryProvider } from "../../../shared/components/QueryProvider";
import { UpdateButton } from "./UpdateButton";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("offers an update when the tab detects a different build", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "first");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ buildId: "second" })),
  );
  render(
    <QueryProvider>
      <AppDialogProvider>
        <UpdateButton />
      </AppDialogProvider>
    </QueryProvider>,
  );
  const button = await screen.findByRole("button", {
    name: "Update available. Reload TodoCal",
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });
  fireEvent.click(button);
  expect(
    screen.getByRole("alertdialog", { name: "Reload to update TodoCal?" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Not now" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(reload).not.toHaveBeenCalled();
  fireEvent.click(button);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Reload now" }));
  });
  expect(reload).toHaveBeenCalledOnce();
});
