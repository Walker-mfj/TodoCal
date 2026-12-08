import { requiredAt } from "../../../../../tests/requiredAt";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DayStrip, DayStripSkeleton } from "./index";
import { calendarEvents } from "../../utils/calendarEvents";
import type { Task, Day } from "../../../../shared/api/domainTypes";
const unsupported = "America/Coyhaique";
const task: Task = {
  id: "old",
  title: "Historical task",
  description: "",
  groupId: null,
  priority: "medium",
  status: "incomplete",
  revision: 1,
  scheduledDate: "2026-10-20",
  scheduledEndDate: "2026-10-20",
  startTime: "09:00",
  endTime: "10:00",
  scheduledStartAt: "2026-10-20T12:00:00Z",
  scheduledEndAt: "2026-10-20T13:00:00Z",
  deadline: null,
  estimatedPomodoros: null,
  createdAt: "",
  updatedAt: "",
  seriesId: "series",
  originalOccurrenceDate: "2026-10-20",
};
const day: Day = {
  date: "2026-10-20",
  timezone: unsupported,
  finalized: true,
  planned: 1,
  completed: 0,
  percentage: 0,
  entries: [{ task, groupName: null, groupColor: null }],
};
beforeEach(() => {
  const original = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    function (locales, options) {
      if (options?.timeZone === unsupported)
        throw new RangeError("Unsupported timezone");
      return new original(locales, options);
    },
  );
});
afterEach(() => vi.restoreAllMocks());
it("opens a historical day using server counts", () => {
  const open = vi.fn();
  render(
    <>
      <DayStrip days={[day]} onOpen={open} />
    </>,
  );
  expect(screen.getByText("0/1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Tue 20/ }));
  expect(open).toHaveBeenCalledWith(day.date);
});
it("keeps unsupported snapshot calendar events visible but not draggable", () => {
  const events = calendarEvents({
    days: [day],
    groups: [],
    filter: () => true,
    disabled: false,
    zone: "Asia/Tokyo",
  });
  expect(events).toHaveLength(1);
  expect(requiredAt(events, 0)).toMatchObject({
    start: "2026-10-20T09:00:00",
    end: "2026-10-20T10:00:00",
    editable: false,
  });
  expect(requiredAt(events, 0).title).toContain("Saved schedule");
});

it("keeps a live day accessible when its timezone comparison is unavailable", () => {
  render(<DayStrip days={[{ ...day, finalized: false }]} onOpen={() => {}} />);
  expect(
    screen.getByText(/Update your browser to compare dates/),
  ).toBeVisible();
  expect(screen.queryByText("Upcoming")).not.toBeInTheDocument();
});

it.each([
  ["2026-12-01", 31, 1],
  ["2026-08-01", 31, 5],
  ["2027-02-01", 28, 0],
])(
  "aligns the monthly loading grid with the loaded first day (%s)",
  (date, dayCount, offset) => {
    const { container, rerender } = render(
      <DayStripSkeleton firstDate={date} dayCount={dayCount} month />,
    );
    const grid = container.querySelector(".day-strip")!;
    expect(grid.querySelectorAll(".weekday-heading")).toHaveLength(7);
    expect(grid.querySelectorAll(".day-progress")).toHaveLength(dayCount);
    const firstLoadingDay = grid.querySelector(".day-progress")!;
    const firstIndex = Array.from(grid.children).indexOf(firstLoadingDay);
    expect(firstIndex).toBe(7 + offset);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<DayStrip days={[{ ...day, date }]} onOpen={vi.fn()} month />);
    const loadedGrid = container.querySelector(".day-strip")!;
    expect(
      Array.from(loadedGrid.children).indexOf(screen.getByRole("button")),
    ).toBe(7 + offset);
  },
);

it("renders seven noninteractive weekly placeholders", () => {
  const { container } = render(
    <DayStripSkeleton firstDate="2026-11-23" dayCount={7} month={false} />,
  );
  expect(container.querySelectorAll(".weekday-heading")).toHaveLength(0);
  expect(container.querySelectorAll(".day-progress")).toHaveLength(7);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
