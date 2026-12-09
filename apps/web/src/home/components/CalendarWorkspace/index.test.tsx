import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { CalendarRange, Task } from "../../../shared/api/domainTypes";
import { CalendarWorkspace } from "./index";

const task = { id: "task", title: "Evening task", priority: "medium" } as Task;
const props: ComponentProps<typeof CalendarWorkspace> = {
  children: <div>Calendar</div>,
  calendar: { error: null, refetch: vi.fn() },
  unscheduled: { error: null },
  unscheduledOpen: false,
  setUnscheduledOpen: vi.fn(),
  allGroups: [],
  filter: (task) => task.priority === "high",
  onClearFilters: vi.fn(),
  taskActionsDisabled: false,
  complete: vi.fn(),
  onTask: vi.fn(),
  onCreate: vi.fn(),
  onViewAll: vi.fn(),
};

it.each(["live", "history"])(
  "explains when filters hide all %s tasks and offers to clear them",
  async (source) => {
    const data = {
      tasks: source === "live" ? [task] : [],
      days:
        source === "history" ? [{ entries: [{ task }], finalized: true }] : [],
      overlappingHistory: [],
      warnings: [],
    } as unknown as CalendarRange;
    const { rerender } = render(
      <CalendarWorkspace {...props} calendar={{ ...props.calendar, data }} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your filters hide all tasks in this calendar range",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Daily progress still includes all tasks",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Clear filters" }),
    );
    expect(props.onClearFilters).toHaveBeenCalled();
    rerender(
      <CalendarWorkspace
        {...props}
        calendar={{ ...props.calendar, data }}
        filter={() => true}
      />,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  },
);

it("does not blame filters when the calendar has no tasks or failed to load", () => {
  const { rerender } = render(<CalendarWorkspace {...props} />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  rerender(
    <CalendarWorkspace
      {...props}
      calendar={{
        ...props.calendar,
        error: new Error("Unavailable"),
        data: {
          tasks: [task],
          days: [],
          warnings: [],
        } as unknown as CalendarRange,
      }}
    />,
  );
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry calendar" })).toBeVisible();
});
