import { expect, it } from "vitest";
import type { Task } from "../../../shared/api/domainTypes";
import { taskFocusPlan } from "./taskFocusPlan";

const task: Task = {
  id: "read",
  title: "Read",
  description: "",
  status: "incomplete",
  priority: "medium",
  revision: 1,
  groupId: null,
  seriesId: null,
  originalOccurrenceDate: null,
  deadline: null,
  createdAt: "",
  updatedAt: "",
  scheduledDate: "2026-12-19",
  startTime: "09:00",
  endTime: "09:30",
  scheduledStartAt: "2026-12-19T09:00:00Z",
  scheduledEndAt: "2026-12-19T09:30:00Z",
  estimatedPomodoros: 2,
  focusMinutes: 40,
};

it("leaves the schedule and task plan empty for free focus", () => {
  expect(taskFocusPlan(undefined, 25)).toEqual({
    scheduled: null,
    planSeconds: null,
  });
});

it("keeps one focus session separate from the scheduled duration", () => {
  expect(taskFocusPlan(task, 25)).toEqual({
    scheduled: 30,
    planSeconds: 40 * 60,
  });
});

it.each([{ estimatedPomodoros: null }, { focusMinutes: null }])(
  "uses the account duration when the task plan is incomplete (%j)",
  (missing) => {
    expect(taskFocusPlan({ ...task, ...missing }, 25)).toEqual({
      scheduled: 30,
      planSeconds: 25 * 60,
    });
  },
);

it("keeps the task duration without a scheduled time", () => {
  const untimed = {
    ...task,
    startTime: null,
    endTime: null,
    scheduledStartAt: null,
    scheduledEndAt: null,
  };
  expect(taskFocusPlan(untimed, 25)).toEqual({
    scheduled: null,
    planSeconds: 40 * 60,
  });
});
