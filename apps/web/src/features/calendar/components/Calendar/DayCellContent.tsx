import {
  type ReactNode,
  useCallback,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Draggable } from "@fullcalendar/interaction";
import type { calendarInteractions } from "../../utils/calendarInteractions";
import { createPortal } from "react-dom";
import type { EventInput } from "@fullcalendar/core";
import type { Task } from "../../../../shared/api/domainTypes";
import { priorityLabels } from "../../../../shared/constants/priorityLabels";
import type { FocusView } from "../../../focus";
import { CalendarEventContent } from "../EventContent";

export function taskLabel(task: Task, title: string, start: string) {
  return `${title}, ${priorityLabels[task.priority]} priority, ${task.status === "complete" ? "Completed" : "To do"}, ${start}`;
}

type CardProps = {
  date: string;
  taskDrag: ReturnType<typeof calendarInteractions>["taskDrag"];
  onTask: (task: Task, historical: boolean) => void;
  focus: FocusView;
  defaultFocusMinutes: number;
  onOpenFocus: () => void;
};

// FullCalendar invokes dayCellContent in both the grid and its popover.
// Append only the sorted tail after the native cards, without expanding
// the event source or measuring those rows in the underlying grid.
export function DayCellContent({
  children,
  className,
  extra,
  ...props
}: CardProps & {
  children: ReactNode;
  className?: string | undefined;
  extra: EventInput[];
}) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const attach = useCallback((el: HTMLDivElement | null) => {
    const container = el?.closest<HTMLElement>(
      ".fc-more-popover .fc-popover-body",
    );
    if (container) setBody(container);
  }, []);
  return (
    <>
      <div ref={attach} className={className}>
        {children}
      </div>
      {body && createPortal(<OverflowCards {...props} extra={extra} />, body)}
    </>
  );
}

function OverflowCards({
  date,
  extra,
  taskDrag,
  onTask,
  ...focusProps
}: CardProps & { extra: EventInput[] }) {
  const list = useRef<HTMLDivElement>(null);
  const dragged = useRef<Task | undefined>(undefined);
  const getTask = useEffectEvent(
    (el: HTMLElement) =>
      extra.find((event) => event.id === el.dataset["overflowTask"])
        ?.extendedProps?.["task"] as Task | undefined,
  );
  const start = useEffectEvent((task: Task) => taskDrag.start(task));
  const stop = useEffectEvent((task: Task, release: MouseEvent | TouchEvent) =>
    taskDrag.stop(task, release),
  );
  useLayoutEffect(() => {
    if (!list.current) return;
    // These rows aren't in FullCalendar's event store. Delegate one drag
    // source to the whole list and share the native backlog drop handling.
    const drag = new Draggable(list.current, {
      itemSelector: "[data-overflow-task]",
      eventData: (el) => {
        const task = getTask(el);
        dragged.current = task;
        if (!task) return { create: false };
        return {
          title: task.title,
          duration: "00:30:00",
          extendedProps: { task, overflowDate: date },
        };
      },
    });
    drag.dragging.mirror.revertDuration = 0;
    drag.dragging.emitter.on("pointerdown", () => {
      dragged.current = undefined;
    });
    drag.dragging.emitter.on("dragstart", () => {
      if (dragged.current) start(dragged.current);
    });
    drag.dragging.emitter.on(
      "dragend",
      ({ origEvent }: { origEvent: MouseEvent | TouchEvent }) => {
        if (dragged.current) stop(dragged.current, origEvent);
      },
    );
    return () => drag.destroy();
  }, [date]);

  return (
    <div ref={list}>
      {extra.map((event) => {
        const task = event.extendedProps?.["task"] as Task;
        const title = event.title ?? task.title;
        const historical = Boolean(event.extendedProps?.["historical"]);
        const complete = task.status === "complete";
        return (
          <div
            key={task.id}
            data-overflow-task={event.editable ? task.id : undefined}
            className={`fc-event fc-event-start fc-event-end fc-daygrid-event fc-daygrid-block-event fc-h-event${complete ? " event-complete" : ""}${historical ? " event-historical" : ""}`}
            style={{
              color: event.textColor,
              backgroundColor: event.backgroundColor,
              borderColor: event.borderColor,
            }}
          >
            <CalendarEventContent
              {...focusProps}
              task={task}
              title={title}
              accessibleLabel={taskLabel(task, title, date)}
              timeText=""
              priority={task.priority}
              compact
              complete={complete}
              draft={false}
              repeating={!!task.seriesId}
              onOpenTask={(keyboard) => {
                if (keyboard || dragged.current?.id !== task.id)
                  onTask(task, historical);
              }}
            />
          </div>
        );
      })}
    </div>
  );
}
