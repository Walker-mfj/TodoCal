import type { EventDropArg, DateSelectArg } from "@fullcalendar/core";
import type {
  EventResizeDoneArg,
  EventReceiveArg,
  EventDragStartArg,
  EventDragStopArg,
  DateClickArg,
} from "@fullcalendar/interaction";
import type { Task } from "../../../shared/api/domainTypes";
import { taskSchedule } from "../../../shared/utils/taskSchedule";
import type { CalendarDraft, CalendarSlot } from "../types/calendarTypes";
import { scheduleFromDrop, type Schedule } from "./interactions";
import { slotDraft } from "./slotDraft";
type Options = {
  draftPreview?: CalendarDraft | null | undefined;
  disabled: boolean;
  draftDisabled: boolean;
  zone?: string;
  onCreate: (slot: CalendarSlot) => void;
  onDragTaskChange?: ((task: Task | null) => void) | undefined;
  onSchedule: (task: Task, schedule: Schedule, before?: string | null) => void;
  onScheduleError: (error: unknown) => void;
};
export function calendarInteractions({
  draftPreview,
  disabled,
  draftDisabled,
  zone = "UTC",
  onCreate,
  onDragTaskChange,
  onSchedule,
  onScheduleError,
}: Options) {
  const moveDraft = (
    start: string,
    end: string | undefined,
    allDay: boolean,
    kind: "move" | "resize" | "month",
  ) => {
    if (!draftPreview || disabled || draftDisabled) return;
    const schedule = scheduleFromDrop(
      {
        scheduledDate: draftPreview.draft.scheduledDate ?? null,
        scheduledEndDate: draftPreview.draft.scheduledEndDate ?? null,
        startTime: draftPreview.draft.startTime || null,
        endTime: draftPreview.draft.endTime || null,
      },
      start,
      end,
      allDay,
      kind,
      zone,
    );
    onCreate({
      scheduledDate: schedule.scheduledDate || "",
      startTime: schedule.startTime || "",
      endTime: schedule.endTime || "",
      ...(schedule.scheduledEndDate
        ? { scheduledEndDate: schedule.scheduledEndDate }
        : {}),
    });
  };
  const taskDrag = {
    start(task: Task) {
      if (!disabled && task.status !== "complete") onDragTaskChange?.(task);
    },
    stop(task: Task | undefined, release: MouseEvent | TouchEvent) {
      const point =
        "changedTouches" in release ? release.changedTouches[0] : release;
      const target =
        point && document.elementFromPoint(point.clientX, point.clientY);
      const overPreview = target
        ?.closest("[data-unschedule-target]")
        ?.closest("[data-backlog-list]")
        ?.querySelector<HTMLElement>("[data-drop-preview]");
      onDragTaskChange?.(null);
      if (
        overPreview &&
        release.type !== "touchcancel" &&
        !disabled &&
        task &&
        task.status !== "complete"
      ) {
        onSchedule(
          task,
          {
            scheduledDate: null,
            scheduledEndDate: null,
            startTime: null,
            endTime: null,
          },
          overPreview.dataset["beforeTask"] || null,
        );
      }
    },
  };
  return {
    taskDrag,
    eventDragStart: ({ event }: EventDragStartArg) => {
      const { task, draft } = event.extendedProps;
      if (!draft && task) taskDrag.start(task);
    },
    eventDragStop: ({ event, jsEvent }: EventDragStopArg) => {
      const { task, draft } = event.extendedProps;
      // FullCalendar also forwards native touchend events on touch devices.
      taskDrag.stop(draft ? undefined : task, jsEvent);
    },
    eventDrop: (arg: EventDropArg) => {
      try {
        if (arg.oldEvent.extendedProps["draft"]) {
          const { startStr, endStr, allDay } = arg.event;
          arg.revert();
          moveDraft(
            startStr,
            endStr || undefined,
            allDay,
            arg.view.type === "dayGridMonth" ? "month" : "move",
          );
          return;
        }
        if (
          arg.oldEvent.extendedProps["historical"] &&
          arg.oldEvent.extendedProps["zone"] &&
          arg.oldEvent.extendedProps["zone"] !== zone
        ) {
          arg.revert();
          return;
        }
        const task = arg.oldEvent.extendedProps["task"] as Task;
        const schedule = scheduleFromDrop(
          {
            ...task,
            ...taskSchedule(task, arg.oldEvent.extendedProps["zone"] ?? zone),
          },
          arg.event.startStr,
          arg.event.endStr || undefined,
          arg.event.allDay,
          arg.view.type === "dayGridMonth" ? "month" : "move",
          zone,
        );
        arg.revert();
        onSchedule(task, schedule);
      } catch (error) {
        arg.revert();
        onScheduleError(error);
      }
    },
    eventResize: (arg: EventResizeDoneArg) => {
      try {
        if (arg.oldEvent.extendedProps["draft"]) {
          const { startStr, endStr, allDay } = arg.event;
          arg.revert();
          moveDraft(startStr, endStr || undefined, allDay, "resize");
          return;
        }
        if (
          arg.oldEvent.extendedProps["historical"] &&
          arg.oldEvent.extendedProps["zone"] &&
          arg.oldEvent.extendedProps["zone"] !== zone
        ) {
          arg.revert();
          return;
        }
        const task = arg.oldEvent.extendedProps["task"] as Task;
        const schedule = scheduleFromDrop(
          {
            ...task,
            ...taskSchedule(task, arg.oldEvent.extendedProps["zone"] ?? zone),
          },
          arg.event.startStr,
          arg.event.endStr || undefined,
          arg.event.allDay,
          "resize",
          zone,
        );
        arg.revert();
        onSchedule(task, schedule);
      } catch (error) {
        arg.revert();
        onScheduleError(error);
      }
    },
    eventReceive: (arg: EventReceiveArg) => {
      // Dropping an overflow card back on its own popover is a no-op.
      if (
        arg.event.allDay &&
        arg.event.startStr === arg.event.extendedProps["overflowDate"]
      ) {
        arg.revert();
        return;
      }
      try {
        const task = arg.event.extendedProps["task"] as Task;
        const schedule = scheduleFromDrop(
          task,
          arg.event.startStr,
          arg.event.endStr || undefined,
          arg.event.allDay,
          arg.view.type === "dayGridMonth" ? "month" : "move",
          zone,
        );
        arg.revert();
        onSchedule(task, schedule);
      } catch (error) {
        arg.revert();
        onScheduleError(error);
      }
    },
    dateClick: (arg: DateClickArg) => {
      // Month cells contain a separate day-details control.
      if (
        arg.jsEvent.target instanceof Element &&
        arg.jsEvent.target.closest(".calendar-progress")
      )
        return;
      if (!disabled) onCreate(slotDraft(arg.dateStr, undefined, arg.allDay));
    },
    select: (arg: DateSelectArg) => {
      if (!disabled) onCreate(slotDraft(arg.startStr, arg.endStr, arg.allDay));
      arg.view.calendar.unselect();
    },
  };
}
