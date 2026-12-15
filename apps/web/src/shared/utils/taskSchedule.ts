import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "./timezone";
import type { Task } from "../api/domainTypes";

export function localScheduleEndpoint(
  date: string,
  time: string,
  zone: string,
) {
  const value = `${date}T${time}`;
  const local = DateTime.fromISO(value, {
    zone: browserCompatibleTimezone(zone),
  });
  if (!local.isValid || local.toFormat("yyyy-MM-dd'T'HH:mm") !== value)
    return null;
  return local
    .getPossibleOffsets()
    .reduce((first, candidate) => (candidate < first ? candidate : first));
}

export function taskSchedule(task: Task, zone?: string) {
  if (zone && task.scheduledStartAt && task.scheduledEndAt) {
    const start = DateTime.fromISO(task.scheduledStartAt, {
      zone: browserCompatibleTimezone(zone),
    });
    const end = DateTime.fromISO(task.scheduledEndAt, {
      zone: browserCompatibleTimezone(zone),
    });
    if (start.isValid && end.isValid) {
      return {
        scheduledDate: start.toISODate(),
        scheduledEndDate: end.toISODate(),
        startTime: start.toFormat("HH:mm"),
        endTime: end.toFormat("HH:mm"),
      };
    }
  }
  return {
    scheduledDate: task.scheduledDate,
    scheduledEndDate: task.scheduledEndDate ?? task.scheduledDate,
    startTime: task.startTime,
    endTime: task.endTime,
  };
}

export function scheduledMinutes(task?: Task | null) {
  if (!task?.scheduledStartAt || !task.scheduledEndAt) return null;
  const minutes =
    (Date.parse(task.scheduledEndAt) - Date.parse(task.scheduledStartAt)) /
    60000;
  return minutes > 0 ? minutes : null;
}

// A focus goal sets the length of each Pomodoro independently of the
// calendar block. Without a goal, use the block as the time budget.
export function taskFocusPlan(
  task: Task | undefined,
  defaultFocusMinutes: number,
) {
  const scheduled = scheduledMinutes(task);
  const minutes = task?.estimatedPomodoros
    ? (task.focusMinutes ?? defaultFocusMinutes)
    : (scheduled ?? task?.focusMinutes);
  return { scheduled, planSeconds: minutes ? minutes * 60 : null };
}
