import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { TimerPanel } from "./index";
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  query: null as any,
  detail: vi.fn(() => ({})),
}));
vi.mock("../../../auth", () => ({
  useSession: () => ({ session: { user: { id: "owner" } }, read: mocks.read }),
  useOwnedQuery: mocks.detail,
}));
vi.mock("@tanstack/react-query", () => ({
  useInfiniteQuery: (query: any) => {
    mocks.query = query;
    return { data: [], isPending: false };
  },
}));
it("closes the timer once on Escape and ignores repeated or composing keys", async () => {
  const onClose = vi.fn();
  render(
    <TimerPanel
      task={null}
      settings={{ timezone: "UTC", focusMinutes: 25 } as any}
      focus={{ state: {}, command: {}, query: {} } as any}
      onClose={onClose}
      onFree={vi.fn()}
    />,
  );
  const close = screen.getByRole("button", { name: /Close focus timer/ });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape", isComposing: true });
  fireEvent.keyDown(close, { key: "Escape", repeat: true });
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
});

it("selects a task without a Pomodoro goal and uses its custom duration", async () => {
  const start = vi.fn();
  render(
    <TimerPanel
      task={
        {
          id: "task",
          title: "No goal",
          estimatedPomodoros: null,
          focusMinutes: 40,
        } as any
      }
      settings={
        {
          timezone: "UTC",
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
        } as any
      }
      focus={
        {
          state: {},
          start,
          remaining: 0,
          blocked: false,
          command: {},
          query: {},
        } as any
      }
      onClose={() => {}}
      onFree={() => {}}
    />,
  );
  expect(screen.getByRole("spinbutton")).toHaveValue(40);
  await userEvent.click(screen.getByRole("button", { name: "Start session" }));
  expect(start).toHaveBeenCalledWith("focus", "task", 40);
});

it("includes today's completed tasks and excludes other days", async () => {
  render(
    <TimerPanel
      task={null}
      settings={
        {
          timezone: "UTC",
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
        } as any
      }
      focus={
        {
          state: {},
          remaining: 0,
          blocked: false,
          command: {},
          query: {},
        } as any
      }
      onClose={() => {}}
      onFree={() => {}}
    />,
  );
  const date = mocks.query.queryKey[2];
  mocks.read.mockResolvedValue({
    items: [
      { id: "today", status: "incomplete", scheduledDate: date },
      { id: "past", status: "incomplete", scheduledDate: "2000-01-01" },
      { id: "done", status: "complete", scheduledDate: date },
    ],
    nextCursor: "next",
  });
  const before = mocks.read.mock.calls.length;
  const result = await mocks.query.queryFn({
    signal: new AbortController().signal,
  });
  expect(mocks.read.mock.calls).toHaveLength(before + 1);
  expect(mocks.query.getNextPageParam(result)).toBe("next");
  expect(result.items.map((task: any) => task.id)).toEqual(["today", "done"]);
  expect(mocks.read.mock.calls.at(-1)?.[0]).toContain("view=today");
  expect(mocks.read.mock.calls.at(-1)?.[0]).not.toContain("status=");
  await mocks.query.queryFn({
    signal: new AbortController().signal,
    pageParam: "next",
  });
  expect(mocks.read.mock.calls.at(-1)?.[0]).toContain("cursor=next");
});

it("names session modes and explains denied notifications without blocking focus", () => {
  render(
    <TimerPanel
      task={null}
      settings={
        {
          timezone: "UTC",
          focusMinutes: 25,
          shortBreakMinutes: 5,
          longBreakMinutes: 15,
        } as any
      }
      focus={
        {
          state: {},
          blocked: false,
          permission: "denied",
          command: {},
          query: {},
        } as any
      }
      onClose={() => {}}
      onFree={() => {}}
    />,
  );
  expect(screen.getByRole("group", { name: "Session mode" })).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Notifications are blocked",
  );
  expect(screen.getByRole("button", { name: "Start session" })).toBeEnabled();
});

it("uses the task's focus goal after reloading a timer outside today's list", () => {
  mocks.detail.mockReturnValueOnce({
    data: { id: "previous", estimatedPomodoros: 1, focusMinutes: 15 },
  });
  render(
    <TimerPanel
      task={null}
      settings={{ timezone: "UTC", focusMinutes: 25 } as any}
      focus={
        {
          state: {
            last: {
              taskId: "previous",
              kind: "focus",
              status: "completed",
              focusSeconds: 1800,
              pomodoros: 1,
            },
          },
          command: {},
          query: {},
        } as any
      }
      onClose={() => {}}
      onFree={() => {}}
    />,
  );
  expect(mocks.detail).toHaveBeenCalledWith("task", "/tasks/previous", true);
  expect(screen.getByRole("status")).toHaveTextContent(
    "30 min focused · 2 Pomodoros.",
  );
});

it.each([
  [10, 20, 20, "0.5 Pomodoros"],
  [25, 50, 25, "1 Pomodoro"],
  [25, 25, 25, "1 Pomodoro"],
  [50, 10, 25, "2 Pomodoros"],
  [65, 50, 25, "2.6 Pomodoros"],
  [60, 20, 30, "2 Pomodoros"],
] as const)(
  "shows %i min focused and %i min scheduled using the %i min Settings default",
  (focused, scheduled, focusMinutes, result) => {
    render(
      <TimerPanel
        task={
          {
            id: "task",
            title: "Read",
            scheduledStartAt: "2026-12-10T10:00:00Z",
            scheduledEndAt: `2026-12-10T10:${scheduled}:00Z`,
          } as any
        }
        settings={{ timezone: "UTC", focusMinutes } as any}
        focus={
          {
            state: {
              last: {
                taskId: "task",
                kind: "focus",
                status: "completed",
                focusSeconds: focused * 60,
                pomodoros: 1,
              },
            },
            command: {},
            query: {},
          } as any
        }
        onClose={() => {}}
        onFree={() => {}}
      />,
    );
    expect(screen.getByText(/Session complete\./)).toHaveTextContent(
      `${focused} min focused · ${scheduled} min scheduled · ${result}.`,
    );
  },
);
