import type { Task } from "../../../shared/api/domainTypes";
import { scheduledMinutes } from "../../../shared/utils/taskSchedule";

// Scheduled time is shown for comparison only. Free focus has no task plan.
export function taskFocusPlan(
  task: Task | undefined,
  defaultFocusMinutes: number,
) {
  if (!task) return { scheduled: null, planSeconds: null };
  const minutes =
    task.estimatedPomodoros && task.focusMinutes
      ? task.focusMinutes
      : defaultFocusMinutes;
  return { scheduled: scheduledMinutes(task), planSeconds: minutes * 60 };
}
