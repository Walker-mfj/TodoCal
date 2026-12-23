import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { AppDialogProvider } from "../../../../shared/components/AppDialog";
import { DayCellContent } from "./DayCellContent";

it("only mounts overflow in the popover and updates actions when the snapshot changes", () => {
  const date = "2026-12-23";
  const onTask = vi.fn();
  const focus = {
    active: null,
    blocked: false,
    receivedAt: 0,
    start: vi.fn(),
    change: vi.fn(),
  };
  const task = {
    id: "fifth",
    title: "Read",
    priority: "high",
    status: "incomplete",
  };
  function cell(historical: boolean) {
    const current = historical
      ? { ...task, title: "Past", status: "complete" }
      : task;
    const extra = {
      id: task.id,
      title: current.title,
      editable: !historical,
      extendedProps: { task: current, historical },
    };
    return (
      <DayCellContent
        date={date}
        extra={[extra]}
        onTask={onTask}
        taskDrag={{ start: vi.fn(), stop: vi.fn() }}
        focus={focus}
        defaultFocusMinutes={25}
        onOpenFocus={vi.fn()}
      >
        {""}
      </DayCellContent>
    );
  }
  function calendar(open: boolean, historical = false) {
    return (
      <AppDialogProvider>
        <div className="fc-daygrid-day">{cell(historical)}</div>
        {open && (
          <div className="fc-more-popover">
            <div className="fc-popover-body">
              <div className="fc-more-popover-misc">{cell(historical)}</div>
              <div className="event-title">Fourth</div>
            </div>
          </div>
        )}
      </AppDialogProvider>
    );
  }
  const view = render(calendar(false));
  expect(screen.queryByText("Read")).toBeNull();
  view.rerender(calendar(true));
  expect(
    [...view.container.querySelectorAll(".event-title")].map(
      (el) => el.textContent,
    ),
  ).toEqual(["Fourth", "Read"]);
  expect(screen.getByText("Read").closest("[data-overflow-task]")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Start focus for Read/ }));
  expect(focus.start).toHaveBeenCalledWith("focus", "fifth", 25);
  expect(onTask).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Read"));
  expect(onTask).toHaveBeenCalledWith(task, false);
  view.rerender(calendar(true, true));
  expect(screen.queryByText("Read")).toBeNull();
  expect(screen.queryByRole("button", { name: /Start focus/ })).toBeNull();
  expect(screen.getByText("Past").closest("[data-overflow-task]")).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: /Past, .* priority, Completed/ }),
  );
  expect(onTask).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Past" }),
    true,
  );
  view.rerender(calendar(false));
  expect(screen.queryByText("Past")).toBeNull();
});
