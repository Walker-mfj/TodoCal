import { requiredAt } from "../../../../../tests/web/requiredAt";
import {
  act,
  fireEvent,
  render,
  screen,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ToastProvider, ToastNotice } from "./index";
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
test("success expires after 3 seconds; warning remains for 6; error persists", async () => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <ToastNotice tone="success">Saved</ToastNotice>
      <ToastNotice tone="warning">Past days are read-only</ToastNotice>
      <ToastNotice tone="error">Retry needed</ToastNotice>
    </ToastProvider>,
  );
  await act(() => vi.advanceTimersByTime(3000));
  expect(screen.queryByText("Saved")).toBeNull();
  expect(screen.getByText("Past days are read-only")).toBeTruthy();
  await act(() => vi.advanceTimersByTime(3000));
  expect(screen.queryByText("Past days are read-only")).toBeNull();
  expect(screen.getByText("Retry needed")).toBeTruthy();
});
test("queues beyond three notifications and reveals next when dismissed", () => {
  render(
    <ToastProvider>
      {["One", "Two", "Three", "Four"].map((text) => (
        <ToastNotice key={text} duration={0}>
          {text}
        </ToastNotice>
      ))}
    </ToastProvider>,
  );
  expect(
    screen.getAllByRole("button", { name: "Dismiss notification" }),
  ).toHaveLength(3);
  expect(screen.queryByText("Four")).toBeNull();
  fireEvent.click(
    requiredAt(
      screen.getAllByRole("button", { name: "Dismiss notification" }),
      0,
    ),
  );
  expect(screen.getByText("Four")).toBeTruthy();
});
test("hover pauses dismissal and actions use current callback", async () => {
  vi.useFakeTimers();
  const action = vi.fn();
  render(
    <ToastProvider>
      <ToastNotice tone="success">
        Saved<button onClick={action}>Undo</button>
      </ToastNotice>
    </ToastProvider>,
  );
  fireEvent.mouseEnter(screen.getByRole("status"));
  await act(() => vi.advanceTimersByTime(10000));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(action).toHaveBeenCalledOnce();
  fireEvent.mouseLeave(screen.getByRole("status"));
  await act(() => vi.advanceTimersByTime(3000));
  expect(screen.queryByText("Saved")).toBeNull();
});
test("closing a source removes its persistent toast", () => {
  const view = render(
    <ToastProvider>
      <ToastNotice tone="error">Connection lost</ToastNotice>
    </ToastProvider>,
  );
  view.rerender(<ToastProvider>{null}</ToastProvider>);
  expect(screen.queryByText("Connection lost")).toBeNull();
});

test("countdown shrinks, retains remaining time, and waits for both hover and focus to leave", async () => {
  vi.useFakeTimers();
  render(
    <ToastProvider>
      <ToastNotice tone="success">Timed</ToastNotice>
      <ToastNotice tone="error">Persistent</ToastNotice>
    </ToastProvider>,
  );
  const toast = screen.getByRole("status");
  const bar = toast.querySelector<HTMLElement>(".toast-countdown > span")!;
  expect(
    screen.getByRole("alert").querySelector(".toast-countdown"),
  ).toBeNull();
  expect(bar.style.transform).toBe("scaleX(1)");
  await act(() => vi.advanceTimersByTime(1500));
  expect(bar.style.transform).toBe("scaleX(0.5)");
  fireEvent.mouseEnter(toast);
  fireEvent.focus(
    requiredAt(
      screen.getAllByRole("button", { name: "Dismiss notification" }),
      0,
    ),
  );
  fireEvent.mouseLeave(toast);
  await act(() => vi.advanceTimersByTime(5000));
  expect(bar.style.transform).toBe("scaleX(0.5)");
  fireEvent.blur(
    requiredAt(
      screen.getAllByRole("button", { name: "Dismiss notification" }),
      0,
    ),
  );
  await act(() => vi.advanceTimersByTime(1450));
  expect(screen.getByText("Timed")).toBeTruthy();
  await act(() => vi.advanceTimersByTime(50));
  expect(screen.queryByText("Timed")).toBeNull();
});

test("changing duration resets the countdown while keyboard focus keeps it paused", async () => {
  vi.useFakeTimers();
  const toast = (duration: number) => (
    <ToastProvider>
      <ToastNotice duration={duration}>Saved</ToastNotice>
    </ToastProvider>
  );
  const view = render(toast(3000));
  await act(() => vi.advanceTimersByTime(1000));
  const dismiss = screen.getByRole("button", { name: "Dismiss notification" });
  fireEvent.focus(dismiss);
  view.rerender(toast(6000));
  await act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByRole("status")).toBeInTheDocument();
  fireEvent.blur(dismiss);
  await act(() => vi.advanceTimersByTime(5999));
  expect(screen.getByRole("status")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTime(1));
  expect(screen.queryByRole("status")).toBeNull();
});
