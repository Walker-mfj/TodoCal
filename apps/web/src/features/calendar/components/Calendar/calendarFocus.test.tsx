import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it, vi } from "vitest";
import { AppDialogProvider } from "../../../../shared/components/AppDialog";
import { CalendarEventContent } from "../EventContent";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

const task = {
  id: "task",
  title: "Read",
  priority: "high",
  status: "incomplete",
  estimatedPomodoros: 2,
  focusMinutes: 25,
  actualFocusSeconds: 2220,
  seriesId: "series",
} as any;
function card(
  overrides: Record<string, unknown> = {},
  controller: Record<string, unknown> = {},
) {
  const focus = {
    active: null,
    receivedAt: performance.now(),
    blocked: false,
    start: vi.fn(),
    change: vi.fn(),
    command: {},
    ...controller,
  };
  const open = vi.fn(),
    click = vi.fn(),
    pointer = vi.fn();
  const result = render(
    <div onClick={click} onPointerDown={pointer}>
      <CalendarEventContent
        title="Read"
        timeText="10:00"
        priority="high"
        compact
        complete={overrides["status"] === "complete"}
        draft={false}
        repeating
        task={{ ...task, ...overrides }}
        focus={focus as any}
        defaultFocusMinutes={30}
        onOpenFocus={open}
      />
    </div>,
    { wrapper: AppDialogProvider },
  );
  return { ...result, focus, open, click, pointer };
}
it("shows actual partial focus adjacent to title and permits excess clocks", () => {
  const { rerender } = card();
  expect(screen.getByLabelText("37 / 50 min focus")).toBeInTheDocument();
  expect(document.querySelectorAll(".focus-stopwatch")).toHaveLength(2);
  expect(document.querySelector('[data-fill="0.48"]')).toBeInTheDocument();
  rerender(
    <CalendarEventContent
      title="Read"
      timeText=""
      compact
      complete={false}
      draft={false}
      repeating={false}
      task={{ ...task, actualFocusSeconds: 4500 }}
    />,
  );
  expect(document.querySelectorAll(".focus-stopwatch")).toHaveLength(3);
});
it("uses the Settings duration for a completed short session without a plan", () => {
  const { container } = card({
    scheduledStartAt: "2026-12-10T10:00:00Z",
    scheduledEndAt: "2026-12-10T10:50:00Z",
    actualFocusSeconds: 1500,
    focusProgress: 1,
    estimatedPomodoros: null,
  });
  expect(
    screen.getByLabelText("25 min focused · 50 min scheduled"),
  ).toBeVisible();
  expect(
    Number(
      container.querySelector(".focus-stopwatch")?.getAttribute("data-fill"),
    ),
  ).toBeCloseTo(25 / 30);
});
it.each([
  [10, 1, [0.5]],
  [20, 2, [1]],
  [30, 3, [1, 0.5]],
  [40, 4, [1, 1]],
] as const)(
  "fills a completed task's 20 min Pomodoros from %i min across short sessions",
  (minutes, sessions, fills) => {
    const { container } = card({
      status: "complete",
      estimatedPomodoros: 1,
      focusMinutes: 20,
      actualFocusSeconds: minutes * 60,
      focusProgress: sessions,
    });
    const clocks = container.querySelectorAll(".focus-stopwatch");
    expect(
      Array.from(clocks, (clock) => Number(clock.getAttribute("data-fill"))),
    ).toEqual(fills);
  },
);
it.each([
  [25, [1]],
  [35, [1, 0.4]],
  [50, [1, 1]],
  [75, [1, 1, 1]],
] as const)(
  "shows the planned Pomodoros covered by one %i min session",
  (minutes, fills) => {
    const { container } = card({
      estimatedPomodoros: 1,
      scheduledStartAt: "2026-12-10T10:00:00Z",
      scheduledEndAt: "2026-12-10T11:00:00Z",
      actualFocusSeconds: minutes * 60,
      focusProgress: 1,
    });
    const clocks = container.querySelectorAll(".focus-stopwatch");
    expect(clocks).toHaveLength(fills.length);
    fills.forEach((fill, i) =>
      expect(Number(clocks[i]?.getAttribute("data-fill"))).toBeCloseTo(fill),
    );
  },
);
it.each([20, 50, null])(
  "uses the 30 min Settings default without a focus goal (scheduled minutes: %s)",
  (scheduled) => {
    const { container } = card({
      estimatedPomodoros: null,
      focusMinutes: null,
      scheduledStartAt: scheduled && "2026-12-10T10:00:00Z",
      scheduledEndAt: scheduled && `2026-12-10T10:${scheduled}:00Z`,
      actualFocusSeconds: 2700,
      focusProgress: 1,
    });
    expect(container.querySelectorAll(".focus-stopwatch")).toHaveLength(2);
    expect(container.querySelector('[data-fill="0.5"]')).toBeInTheDocument();
  },
);
it("ignores a saved session length for conversion when Plan focus is off", () => {
  const { container } = card({
    estimatedPomodoros: null,
    focusMinutes: 15,
    actualFocusSeconds: 3600,
  });
  expect(container.querySelectorAll(".focus-stopwatch")).toHaveLength(2);
});
it.each(["running", "paused"])(
  "counts %s time once across a plan boundary",
  (status) => {
    const { container } = card(
      {
        estimatedPomodoros: 1,
        actualFocusSeconds: 2250,
        finishedFocusSeconds: 1500,
        focusProgress: 1,
      },
      {
        active: {
          taskId: "task",
          kind: "focus",
          status,
          targetSeconds: 900,
          elapsedSeconds: 750,
        },
      },
    );
    expect(container.querySelectorAll(".focus-stopwatch")).toHaveLength(2);
    expect(container.querySelector('[data-fill="0.5"]')).toBeInTheDocument();
  },
);
it("starts focus by keyboard without opening details or initiating a drag", async () => {
  const { focus, open, click, pointer } = card({
    estimatedPomodoros: null,
    focusMinutes: null,
  });
  const button = screen.getByRole("button", {
    name: "Start focus for Read · 30 min",
  });
  fireEvent.pointerDown(button);
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(focus.start).toHaveBeenCalledWith("focus", "task", 30);
  expect(open).toHaveBeenCalledOnce();
  expect(click).not.toHaveBeenCalled();
  expect(pointer).not.toHaveBeenCalled();
});
it.each(["running", "paused"])(
  "offers the existing %s timer instead of starting a second session",
  async (status) => {
    const { focus, open } = card(
      {},
      {
        active: {
          taskId: "other",
          taskTitle: "Other task",
          kind: "focus",
          status,
        },
      },
    );
    await userEvent.click(screen.getByRole("button", { name: /Start focus/ }));
    expect(focus.start).not.toHaveBeenCalled();
    expect(
      screen.getByRole("alertdialog", { name: "Session in progress" }),
    ).toHaveAccessibleDescription(
      "End the current session for Other task before starting another task.",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Open current timer" }),
    );
    expect(open).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  },
);
it("dismisses a session conflict with Escape and returns focus to the card", async () => {
  const { focus, open, click } = card(
    {},
    { active: { kind: "focus", taskId: null, status: "running" } },
  );
  const start = screen.getByRole("button", { name: /Start focus/ });
  await userEvent.click(start);
  expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(start).toHaveFocus();
  expect(focus.start).not.toHaveBeenCalled();
  expect(focus.change).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
  expect(click).not.toHaveBeenCalled();
});
it.each([
  ["running", "Pause", "pause"],
  ["paused", "Resume", "resume"],
])("keeps %s controls on completed tasks", async (status, label, action) => {
  const { focus, open } = card(
    { status: "complete" },
    {
      active: {
        taskId: "task",
        kind: "focus",
        status,
        targetSeconds: 90,
        elapsedSeconds: 0,
      },
    },
  );
  expect(screen.getByText("01:30")).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: `${label} focus for Read` }),
  );
  expect(focus.change).toHaveBeenCalledWith(action);
  expect(open).toHaveBeenCalledTimes(action === "resume" ? 1 : 0);
});
it("hides new focus on done tasks and disables requests while busy", () => {
  card({ status: "complete" });
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("uses a single row when a timed card is too short and restores details when resized", () => {
  let resize: (() => void) | undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get");
  height.mockReturnValue(28);
  try {
    const { container } = render(
      <div className="fc-timegrid-event">
        <CalendarEventContent
          title="Read"
          timeText="10:00 - 10:35"
          compact={false}
          complete={false}
          draft={false}
          repeating={false}
          task={task}
        />
      </div>,
    );
    expect(container.querySelector(".calendar-task-content")).toHaveClass(
      "compact",
    );
    height.mockReturnValue(48);
    act(() => resize?.());
    expect(container.querySelector(".calendar-task-content")).not.toHaveClass(
      "compact",
    );
    expect(screen.getByText("10:00 - 10:35")).toBeInTheDocument();
  } finally {
    height.mockRestore();
    vi.unstubAllGlobals();
  }
});
