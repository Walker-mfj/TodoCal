import type { EventInput } from "@fullcalendar/core";
import type { Day, Group, Task } from "../../../shared/api/domainTypes";
import { supportedBrowserTimezone } from "../../../shared/utils/timezone";
import { projectedSchedule } from "../../../shared/utils/taskSchedule";
import type { CalendarDraft } from "../types/calendarTypes";
import { clockChangeSegments } from "./clockChangeSegments";
import { draftEvent } from "./draftPreview";

export function calendarEvents({
  tasks = [],
  days,
  groups,
  disabled,
  zone = "UTC",
  draftPreview,
}: {
  tasks?: Task[] | undefined;
  days: Day[];
  groups: Group[];
  disabled: boolean;
  zone?: string;
  draftPreview?: CalendarDraft | null | undefined;
}): EventInput[] {
  const colors = new Map(groups.map((group) => [group.id, group.color]));
  const entries = new Map(
    tasks.map((task) => [
      task.id,
      {
        task,
        zone,
        historical: false,
        date: undefined as string | undefined,
        groupColor: null as string | null,
      },
    ]),
  );
  for (const day of days) {
    for (const { task, groupColor, timezone: entryZone, live } of day.entries) {
      if ((day.finalized && !live) || !entries.has(task.id)) {
        entries.set(task.id, {
          task,
          groupColor,
          zone: entryZone || (day.finalized ? day.timezone : zone),
          historical: day.finalized && !live,
          date: day.date,
        });
      }
    }
  }
  const hiddenTaskId =
    draftPreview &&
    (draftEvent(draftPreview, zone) || !draftPreview.draft.scheduledDate)
      ? draftPreview.taskId
      : undefined;
  return Array.from(entries.values()).flatMap(
    ({ task, historical, date, groupColor, zone: eventZone }) => {
      if (task.id === hiddenTaskId) return [];
      const compatibleZone = supportedBrowserTimezone(eventZone);
      const { schedule, instants } = projectedSchedule(
        task,
        compatibleZone ?? undefined,
      );
      const startDate = historical ? date : schedule.scheduledDate || date;
      if (!startDate) return [];
      const start = schedule.startTime
        ? `${startDate}T${schedule.startTime}:00`
        : startDate;
      const end = schedule.endTime
        ? `${schedule.scheduledEndDate || startDate}T${schedule.endTime}:00`
        : undefined;
      const complete = task.status === "complete";
      const accent = complete
        ? "var(--color-success)"
        : groupColor ||
          (task.groupId && colors.get(task.groupId)) ||
          "var(--color-calendar-ungrouped-border)";
      const event: EventInput = {
        id: task.id,
        title: compatibleZone
          ? task.title
          : `${task.title} · Saved schedule (${eventZone}); update your browser`,
        start,
        ...(end ? { end } : {}),
        allDay: !schedule.startTime,
        editable:
          !!compatibleZone && !disabled && !(historical && eventZone !== zone),
        classNames: [
          complete ? "event-complete" : "",
          historical ? "event-historical" : "",
        ],
        display: "block",
        textColor: complete ? accent : "var(--color-ink)",
        borderColor: accent,
        backgroundColor: `color-mix(in srgb, ${accent} 16%, var(--color-panel))`,
        extendedProps: { task, historical, zone: eventZone },
      };
      return compatibleZone
        ? clockChangeSegments(event, instants, compatibleZone)
        : [event];
    },
  );
}
