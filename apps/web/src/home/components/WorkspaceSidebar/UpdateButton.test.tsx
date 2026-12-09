import { render, screen, fireEvent, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { AppDialogProvider } from "../../../shared/components/AppDialog";
import { UpdateButton } from "./UpdateButton";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("offers an update when the tab detects a different build", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "first");
  const close = vi.fn();
  const events = { onmessage: (_event: MessageEvent<string>) => {}, close };
  vi.stubGlobal(
    "EventSource",
    vi.fn(function () {
      return events;
    }),
  );
  const { unmount } = render(<UpdateButton />, { wrapper: AppDialogProvider });
  act(() => events.onmessage(new MessageEvent("message", { data: "first" })));
  expect(screen.queryByRole("button")).toBeNull();
  act(() => events.onmessage(new MessageEvent("message", { data: "second" })));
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
  unmount();
  expect(close).toHaveBeenCalledOnce();
});
