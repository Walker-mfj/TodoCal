import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/api/domainTypes";
import {
  confirmBacklogPlacement,
  prepareBacklogPlacement,
  saveOrder,
} from "../../hooks/useTaskOrder";
import { OrderedTasks } from "./index";

function task(id: string, seriesId: string | null = null): Task {
  return {
    id,
    title: id,
    description: "",
    groupId: null,
    priority: "medium",
    status: "incomplete",
    revision: 1,
    scheduledDate: null,
    startTime: null,
    endTime: null,
    deadline: null,
    estimatedPomodoros: null,
    createdAt: "",
    updatedAt: "",
    seriesId,
    originalOccurrenceDate: null,
  };
}

afterEach(() => {
  localStorage.removeItem("focus:first:task-order");
  localStorage.removeItem("focus:second:task-order");
});

it.each([
  { calendar: false, key: "series" },
  { calendar: true, key: "occurrence" },
])(
  "reorders only visible slots using the $key identity",
  ({ calendar, key }) => {
    saveOrder("first", [key, "filtered", "other"]);
    saveOrder("second", ["other", key]);
    render(
      <OrderedTasks
        calendar={calendar}
        owner="first"
        items={[task("other"), task("occurrence", "series")]}
        zone="UTC"
        groups={[]}
        disabled={false}
        complete={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const handle = screen.getByRole("button", { name: "Reorder occurrence" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(localStorage.getItem("focus:first:task-order")).toBe(
      JSON.stringify(["other", "filtered", key]),
    );
    expect(localStorage.getItem("focus:second:task-order")).toBe(
      JSON.stringify(["other", key]),
    );
  },
);

it("applies a backlog slot only once for the matching owner and command", () => {
  const items = [task("left"), task("right")];
  saveOrder("first", ["left", "right"]);
  prepareBacklogPlacement("first", "move", items, task("new"), "right");
  confirmBacklogPlacement("second", "move");
  confirmBacklogPlacement("first", "older");
  expect(localStorage.getItem("focus:second:task-order")).toBeNull();
  expect(localStorage.getItem("focus:first:task-order")).toBe(
    '["left","right"]',
  );
  confirmBacklogPlacement("first", "move");
  expect(localStorage.getItem("focus:first:task-order")).toBe(
    '["left","new","right"]',
  );
  saveOrder("first", ["new", "left", "right"]);
  confirmBacklogPlacement("first", "move");
  expect(localStorage.getItem("focus:first:task-order")).toBe(
    '["new","left","right"]',
  );
});
