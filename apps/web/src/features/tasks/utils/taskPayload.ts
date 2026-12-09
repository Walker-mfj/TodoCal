import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "../../../shared/utils/timezone";
import {
  localScheduleEndpoint,
  taskSchedule,
} from "../../../shared/utils/taskSchedule";
import type { Draft } from "../types/taskTypes";
import type { Task } from "../../../shared/api/domainTypes";
import type { components } from "../../../shared/api/apiTypes.generated";
export class FieldError extends Error {
  constructor(
    public field: keyof Draft,
    message: string,
  ) {
    super(message);
  }
}

export function taskPayload(
  d: Draft,
  zone: string,
  {
    unchangedSchedule = false,
    editing = false,
    previousTask,
    recurrenceScope,
  }: {
    unchangedSchedule?: boolean;
    editing?: boolean;
    previousTask?: Task | undefined;
    recurrenceScope?: "one" | "following" | undefined;
  } = {},
): components["schemas"]["TaskInput"] {
  if (!d.title.trim()) throw new FieldError("title", "Add a task title.");
  if (
    d.focusMinutes &&
    (!Number.isInteger(Number(d.focusMinutes)) ||
      Number(d.focusMinutes) < 1 ||
      Number(d.focusMinutes) > 180)
  )
    throw new FieldError(
      "focusMinutes",
      "Choose a session duration between 1 and 180 minutes.",
    );
  if (!unchangedSchedule && (d.startTime || d.endTime)) {
    if (!d.scheduledDate)
      throw new FieldError(
        "scheduledDate",
        "Choose a date for the scheduled time.",
      );
    if (!d.startTime || !d.endTime)
      throw new FieldError(
        d.startTime ? "endTime" : "startTime",
        "Choose both a start time and an end time.",
      );
    const endDate = d.scheduledEndDate || d.scheduledDate;
    const previous = previousTask && taskSchedule(previousTask, zone);
    const start =
      previousTask?.scheduledStartAt &&
      previous?.scheduledDate === d.scheduledDate &&
      previous?.startTime === d.startTime
        ? DateTime.fromISO(previousTask.scheduledStartAt, {
            zone: browserCompatibleTimezone(zone),
          })
        : localScheduleEndpoint(d.scheduledDate, d.startTime, zone);
    const end =
      previousTask?.scheduledEndAt &&
      previous?.scheduledEndDate === endDate &&
      previous?.endTime === d.endTime
        ? DateTime.fromISO(previousTask.scheduledEndAt, {
            zone: browserCompatibleTimezone(zone),
          })
        : localScheduleEndpoint(endDate, d.endTime, zone);
    if (!start || !end)
      throw new FieldError(
        start ? "endTime" : "startTime",
        "This scheduled time does not exist in your timezone.",
      );
    if (end <= start)
      throw new FieldError(
        endDate < d.scheduledDate ? "scheduledEndDate" : "endTime",
        "Choose an end time after the start time.",
      );
  }
  if (
    !(editing && recurrenceScope === "one") &&
    d.cadence &&
    d.cadence !== "none"
  ) {
    if (!d.scheduledDate)
      throw new FieldError(
        "scheduledDate",
        "Choose a start date for repeating tasks.",
      );
    if (!editing && d.endDate && d.endDate < d.scheduledDate)
      throw new FieldError(
        "endDate",
        "End date must be on or after the start date.",
      );
    if (
      d.cadence === "interval" &&
      (!Number.isInteger(d.intervalDays) ||
        d.intervalDays! < 2 ||
        d.intervalDays! > 365)
    )
      throw new FieldError(
        "intervalDays",
        "Choose an interval between 2 and 365 days.",
      );
  }
  let deadline: string | null = null;
  if (d.deadline) {
    const local = DateTime.fromISO(d.deadline, {
      zone: browserCompatibleTimezone(zone),
    });
    if (!local.isValid || local.toFormat("yyyy-MM-dd'T'HH:mm") !== d.deadline)
      throw new FieldError(
        "deadline",
        "This deadline does not exist in your timezone.",
      );
    const earliest = local
      .getPossibleOffsets()
      .reduce(
        (first, candidate) =>
          candidate.toMillis() < first.toMillis() ? candidate : first,
        local,
      );
    deadline = earliest.toUTC().toISO();
  }
  return {
    title: d.title.trim(),
    description: d.description || "",
    groupId: d.groupId || null,
    priority: d.priority || "medium",
    scheduledDate: d.scheduledDate || null,
    scheduledEndDate:
      d.startTime && d.endTime ? d.scheduledEndDate || null : null,
    startTime: d.startTime || null,
    endTime: d.endTime || null,
    deadline,
    focusMinutes: d.focusMinutes ? Number(d.focusMinutes) : null,
    estimatedPomodoros: d.estimatedPomodoros
      ? Number(d.estimatedPomodoros)
      : null,
  };
}

export function draftFromTask(task: Task, zone: string): Draft {
  const schedule = taskSchedule(task, zone);
  return {
    ...task,
    groupId: task.groupId || "",
    scheduledDate: schedule.scheduledDate || "",
    scheduledEndDate:
      schedule.startTime && schedule.scheduledEndDate !== schedule.scheduledDate
        ? schedule.scheduledEndDate || ""
        : "",
    startTime: schedule.startTime || "",
    endTime: schedule.endTime || "",
    deadline: task.deadline
      ? DateTime.fromISO(task.deadline)
          .setZone(browserCompatibleTimezone(zone))
          .toFormat("yyyy-MM-dd'T'HH:mm")
      : "",
    estimatedPomodoros: task.estimatedPomodoros?.toString() || "",
    focusMinutes: task.focusMinutes?.toString() || "",
  };
}

export function sameDraftSchedule(a: Draft, b: Draft) {
  return (
    (a.scheduledDate || "") === (b.scheduledDate || "") &&
    (a.scheduledEndDate || a.scheduledDate || "") ===
      (b.scheduledEndDate || b.scheduledDate || "") &&
    (a.startTime || "") === (b.startTime || "") &&
    (a.endTime || "") === (b.endTime || "")
  );
}
