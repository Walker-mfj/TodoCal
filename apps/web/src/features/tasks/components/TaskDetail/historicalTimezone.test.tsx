import { QueryProvider } from "../../../../shared/components/QueryProvider";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TaskDetail } from "./index";
import { TaskRow } from "../TaskRow";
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
vi.mock("../../../auth", () => ({
  useOwnedQuery: (name: string) => ({
    isPending: false,
    isFetching: false,
    error: null,
    data:
      name === "historical-day"
        ? day
        : name === "series"
          ? {
              timezone: unsupported,
              task,
              cadence: "daily",
              intervalDays: 1,
              revision: 1,
              endDate: null,
              stoppedAfter: null,
            }
          : name === "following-deletion-preview"
            ? { completedCount: 0, seriesRevision: 1 }
            : undefined,
  }),
}));
beforeEach(() => {
  const original = Intl.DateTimeFormat;
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    function (locales, options) {
      if (options?.timeZone === unsupported)
        throw new RangeError("Unsupported timezone");
      return new original(locales, options);
    },
  );
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() {
      this.open = false;
    },
  });
});
afterEach(() => vi.restoreAllMocks());
it("keeps details and individual deletion accessible while blocking following deletion", () => {
  const close = vi.fn(),
    execute = vi.fn();
  render(
    <TaskDetail
      owner="owner"
      task={{ ...task, originalOccurrenceDate: "2099-10-20" }}
      historical
      zone="Asia/Tokyo"
      groups={[]}
      disabled={false}
      execute={execute}
      onClose={close}
      onEdit={() => {}}
      onCurrent={() => {}}
      onComplete={() => {}}
      onDeleted={() => {}}
    />,
    { wrapper: QueryProvider },
  );
  expect(screen.getByText(/Showing the saved schedule/)).toBeVisible();
  expect(
    screen.getByText(/does not support recurrence timezone/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Delete task" }));
  expect(
    screen.getByRole("button", { name: "This and following" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Delete this occurrence" }),
  ).toBeEnabled();
  expect(execute).not.toHaveBeenCalled();
});

it("shows saved historical task labels without timezone conversion", () => {
  render(
    <TaskRow
      task={task}
      zone={unsupported}
      historical
      draggable
      onOpen={() => {}}
    />,
    { wrapper: QueryProvider },
  );
  expect(screen.getByText(/09:00–10:00/)).toBeVisible();
  expect(screen.getByText(/Saved schedule/)).toBeVisible();
  expect(
    screen.queryByTitle("Drag to schedule; or open task to edit its date"),
  ).not.toBeInTheDocument();
});
