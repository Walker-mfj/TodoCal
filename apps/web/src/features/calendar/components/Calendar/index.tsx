"use client";
import { Button } from "../../../../shared/components/Button";
import { Skeleton } from "../../../../shared/components/Skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import type { FocusView } from "../../../focus";
import { CalendarEventContent, DayGridEvent } from "../EventContent";
import { DayCellContent, taskLabel } from "./DayCellContent";
import { draftEvent, type CalendarDraft } from "../../utils/draftPreview";
import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "../../../../shared/utils/timezone";
import {
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from "react";
import { useGridEvents } from "../../hooks/useGridEvents";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { Schedule } from "../../utils/interactions";
import { calendarInteractions } from "../../utils/calendarInteractions";
import { visibleRows } from "../../utils/gridEvents";
import { MoreLabel } from "./MoreLabel";
import { calendarEvents } from "../../utils/calendarEvents";
import { initialCalendarScrollTime } from "../../utils/initialScrollTime";
import interactionPlugin from "@fullcalendar/interaction";
import {
  completionRatio,
  progressLevel,
} from "../../../../shared/utils/progress";
import {
  type Day,
  type Group,
  type Task,
} from "../../../../shared/api/domainTypes";
import type { CalendarSlot } from "../../types/calendarTypes";
export default function Calendar({
  draftPreview,
  draftDisabled = false,
  loading = false,
  days,
  tasks,
  groups,
  today,
  timezone,
  onRange,
  onMonthMount,
  onTask,
  onCreate,
  disabled,
  onDragTaskChange,
  onSchedule,
  onScheduleError,
  onDay,
  focus,
  defaultFocusMinutes,
  onOpenFocus,
}: {
  focus: FocusView;
  defaultFocusMinutes: number;
  onOpenFocus: () => void;
  draftPreview?: CalendarDraft | null | undefined;
  draftDisabled?: boolean;
  loading?: boolean;
  days: Day[];
  tasks?: Task[] | undefined;
  groups: Group[];
  today: string;
  timezone: string;
  onRange: (from: string, to: string) => void;
  onMonthMount?: (from: string, to: string) => void;
  onTask: (task: Task, historical: boolean) => void;
  onCreate: (seed: CalendarSlot) => void;
  disabled: boolean;
  onDragTaskChange?: ((task: Task | null) => void) | undefined;
  onSchedule: (task: Task, schedule: Schedule, before?: string | null) => void;
  onScheduleError: (error: unknown) => void;
  onDay?: (date: string) => void;
}) {
  // FullCalendar retains its now callback while the UTC grid is mounted.
  const timezoneRef = useRef(timezone);
  useLayoutEffect(() => {
    timezoneRef.current = timezone;
  }, [timezone]);
  const currentTime = useCallback(
    () =>
      DateTime.now()
        .setZone(browserCompatibleTimezone(timezoneRef.current))
        .toFormat("yyyy-MM-dd'T'HH:mm:ss'Z'"),
    [],
  );
  // FullCalendar can apply its initial scroll before the grid can be measured.
  const initialScroll = useMemo(
    () => ({ seconds: initialCalendarScrollTime(timezone, 3600) }),
    [timezone],
  );
  const calendarRef = useRef<FullCalendar>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const previousHeight = useRef(0);
  const scrollFrame = useRef<number | null>(null);
  const alignedScrollTop = useRef<number | null>(null);
  const manualScrollTime = useRef<number | null>(null);
  const gridObserver = useRef<ResizeObserver | null>(null);
  const observedGrid = useRef<HTMLElement | null>(null);
  const scrollToCurrentTime = useCallback(function autoScroll() {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = requestAnimationFrame(() => {
      // FullCalendar completes its own sizing in the next frame.
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = null;
        const container = containerRef.current;
        if (!container) return;
        const slots =
          container.querySelector<HTMLElement>(".fc-timegrid-slots");
        if (slots) {
          const scroller = slots.closest<HTMLElement>(".fc-scroller");
          if (!scroller) return;
          if (observedGrid.current !== slots) {
            gridObserver.current?.disconnect();
            observedGrid.current = slots;
            const size = {
              viewport: scroller.clientHeight,
              grid: slots.offsetHeight,
            };
            gridObserver.current = new ResizeObserver(() => {
              const wasUnmeasurable = !size.viewport || !size.grid;
              const gridChanged = size.grid !== slots.offsetHeight;
              const viewportChanged = size.viewport !== scroller.clientHeight;
              size.grid = slots.offsetHeight;
              size.viewport = scroller.clientHeight;
              // Finish alignment as layout settles, but do not overwrite a
              // user's chosen position when untimed content changes height.
              if (
                (gridChanged || viewportChanged) &&
                (wasUnmeasurable ||
                  scroller.scrollTop === alignedScrollTop.current)
              )
                autoScroll();
            });
            gridObserver.current.observe(scroller);
            gridObserver.current.observe(slots);
          }
          if (!slots.offsetHeight || !scroller.clientHeight) return;
          const pixelsPerSecond = slots.offsetHeight / 86400;
          if (manualScrollTime.current !== null) {
            scroller.scrollTop = Math.round(
              manualScrollTime.current * pixelsPerSecond,
            );
            manualScrollTime.current = null;
            alignedScrollTop.current = null;
            return;
          }
          scroller.scrollTop =
            initialCalendarScrollTime(
              timezoneRef.current,
              scroller.clientHeight / pixelsPerSecond,
            ) * pixelsPerSecond;
          alignedScrollTop.current = scroller.scrollTop;
          return;
        }
        // Month view has day rows. Reveal today's row within its own scroller.
        const day = container.querySelector<HTMLElement>(
          ".fc-daygrid-day.fc-day-today",
        );
        const scroller = day?.closest<HTMLElement>(".fc-scroller");
        if (!day || !scroller) return;
        const row = day.closest("tr") ?? day;
        const bounds = row.getBoundingClientRect();
        const viewport = scroller.getBoundingClientRect();
        if (bounds.top < viewport.top)
          scroller.scrollTop += bounds.top - viewport.top;
        else if (bounds.bottom > viewport.bottom)
          scroller.scrollTop += Math.min(
            bounds.top - viewport.top,
            bounds.bottom - viewport.bottom,
          );
      });
    });
  }, []);
  useEffect(() => {
    scrollToCurrentTime();
  }, [timezone, scrollToCurrentTime]);
  useEffect(() => {
    if (!containerRef.current) return;
    previousHeight.current = containerRef.current.clientHeight;
    const observer = new ResizeObserver(() => {
      calendarRef.current?.getApi().updateSize();
      const height = containerRef.current?.clientHeight;
      // Opening the editor or sidebar only changes width. Preserve the
      // user's selected time while FullCalendar recalculates column widths.
      if (height !== previousHeight.current) {
        previousHeight.current = height ?? previousHeight.current;
        const scroller = observedGrid.current?.closest(".fc-scroller");
        if (
          !scroller?.isConnected ||
          scroller.scrollTop === alignedScrollTop.current
        )
          scrollToCurrentTime();
      }
    });
    observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      gridObserver.current?.disconnect();
      observedGrid.current = null;
      if (scrollFrame.current !== null)
        cancelAnimationFrame(scrollFrame.current);
    };
  }, [scrollToCurrentTime]);
  useEffect(() => () => onDragTaskChange?.(null), [onDragTaskChange]);
  const preview = draftEvent(draftPreview, timezone);
  if (preview) preview.editable = !disabled && !draftDisabled;
  const events = useMemo(
    () =>
      calendarEvents({
        days,
        tasks,
        groups,
        disabled,
        draftPreview,
        zone: timezone,
      }),
    [days, tasks, groups, disabled, draftPreview, timezone],
  );
  const grid = useGridEvents(events, containerRef);
  const { taskDrag, ...interactions } = calendarInteractions({
    draftPreview,
    disabled,
    draftDisabled,
    zone: timezone,
    onCreate,
    onDragTaskChange,
    onSchedule,
    onScheduleError,
  });
  const progress = (date: string) => {
    const day = days.find((d) => d.date === date);
    if (!day) {
      if (!loading) return null;
      return (
        <span
          className={cx(
            "calendar-progress calendar-progress-placeholder control",
          )}
          aria-hidden="true"
        >
          <Skeleton width={48} height={10} />
        </span>
      );
    }
    const summary =
      day.percentage === null
        ? date > today
          ? "Upcoming"
          : "No plan"
        : `${day.percentage === 100 ? "✓ " : ""}${day.percentage}%`;
    const count =
      day.percentage === null ? "" : ` · ${day.completed}/${day.planned}`;
    return (
      <Button
        className={cx(
          `calendar-progress ${progressLevel(completionRatio(day))}`,
        )}
        aria-label={`${summary}${count}, daily progress ${date}`}
        onClick={(event) => {
          event.stopPropagation();
          onDay?.(date);
        }}
      >
        {summary}
        {count && <span className={styles["progress-count"]}>{count}</span>}
      </Button>
    );
  };
  return (
    <div
      className={cx("calendar-wrap")}
      ref={containerRef}
      aria-busy={loading || undefined}
    >
      <FullCalendar
        ref={calendarRef}
        plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView="timeGridWeek"
        initialDate={today}
        now={currentTime}
        nowIndicator
        // Event instants and the current time are projected before entering the wall-clock grid.
        timeZone="UTC"
        nextDayThreshold="00:00:00"
        firstDay={1}
        dayHeaderContent={(arg) => (
          <div>
            {arg.text}
            {arg.view.type !== "dayGridMonth" &&
              progress(arg.date.toISOString().slice(0, 10))}
          </div>
        )}
        dayCellContent={(arg) => {
          const date = arg.date.toISOString().slice(0, 10);
          const month = arg.view.type === "dayGridMonth";
          const className =
            month && arg.dayNumberText ? cx("month-day-heading") : undefined;
          const heading = month ? (
            <>
              <span className={cx("month-day-number")}>
                {arg.dayNumberText}
              </span>
              {progress(date)}
            </>
          ) : (
            arg.dayNumberText
          );
          // Numbered month cells belong to the grid. FullCalendar renders the
          // popover date in its own header, leaving dayNumberText empty here.
          const extra = !arg.dayNumberText && grid.overflow.get(date);
          if (!extra) return <div className={className}>{heading}</div>;
          return (
            <DayCellContent
              className={className}
              date={date}
              extra={extra}
              taskDrag={taskDrag}
              onTask={onTask}
              focus={focus}
              defaultFocusMinutes={defaultFocusMinutes}
              onOpenFocus={onOpenFocus}
            >
              {heading}
            </DayCellContent>
          );
        }}
        headerToolbar={{
          left: "prev,next today",
          center: "title",
          right: "timeGridDay,timeGridWeek,dayGridMonth",
        }}
        buttonText={{
          prev: "Previous",
          next: "Next",
          today: "Today",
          day: "Day",
          week: "Week",
          month: "Month",
        }}
        dayCellDidMount={({ el, date, view }) => {
          if (view.type.startsWith("timeGrid")) {
            el.tabIndex = 0;
            el.setAttribute(
              "aria-label",
              `Time slots for ${date.toISOString().slice(0, 10)}`,
            );
          }
        }}
        allDayText="Untimed"
        height="100%"
        scrollTimeReset={false}
        scrollTime={initialScroll}
        slotMinTime="00:00:00"
        slotMaxTime="24:00:00"
        slotDuration="00:30:00"
        slotLabelFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
        eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
        dayMaxEvents={visibleRows}
        moreLinkContent={({ num }) => (
          <MoreLabel num={num} overflow={grid.overflow} />
        )}
        moreLinkClick={({ date, allSegs }) => {
          // Only untimed tasks form a sorted tail. For a mixed month cell or
          // an unsaved draft let FullCalendar place all cards in native order.
          if (
            allSegs.some(
              ({ event }) => !event.allDay || event.extendedProps["draft"],
            )
          )
            grid.open(date.toISOString().slice(0, 10));
          return "popover";
        }}
        dayCellWillUnmount={({ el, date }) => {
          if (el.classList.contains("fc-more-popover"))
            grid.close(date.toISOString().slice(0, 10));
        }}
        views={{ dayGridMonth: { dayMaxEvents: true } }}
        slotEventOverlap={false}
        eventMinHeight={16}
        eventShortHeight={32}
        selectable={!disabled}
        selectMirror
        // A click uses the 30-minute dateClick default; only dragging selects.
        selectMinDistance={5}
        editable={!disabled}
        droppable={!disabled}
        // Backlog drops finish in eventDragStop, including when CSS transitions are disabled.
        dragRevertDuration={0}
        eventResizableFromStart
        snapDuration="00:15:00"
        {...interactions}
        events={preview ? [...grid.events, preview] : grid.events}
        viewWillUnmount={({ el }) => {
          const slots = el.querySelector<HTMLElement>(".fc-timegrid-slots");
          const scroller = slots?.closest<HTMLElement>(".fc-scroller");
          if (
            slots?.offsetHeight &&
            scroller?.clientHeight &&
            observedGrid.current === slots
          ) {
            manualScrollTime.current =
              scroller.scrollTop === alignedScrollTop.current
                ? null
                : (scroller.scrollTop / slots.offsetHeight) * 86400;
          }
        }}
        viewDidMount={({ view }) => {
          if (view.type === "dayGridMonth")
            onMonthMount?.(
              view.activeStart.toISOString().slice(0, 10),
              view.activeEnd.toISOString().slice(0, 10),
            );
          scrollToCurrentTime();
        }}
        datesSet={(arg) => {
          grid.setMonthStart(
            arg.view.type === "dayGridMonth" ? arg.startStr : null,
          );
          onRange(arg.startStr.slice(0, 10), arg.endStr.slice(0, 10));
        }}
        eventClick={(arg) => {
          if ((arg.jsEvent.target as HTMLElement).closest(".quick-focus"))
            return;
          const task = arg.event.extendedProps["task"] as Task | undefined;
          if (task)
            onTask(task, Boolean(arg.event.extendedProps["historical"]));
        }}
        eventContent={(arg) => {
          if (
            arg.isMirror &&
            !arg.event.extendedProps["task"] &&
            !arg.event.extendedProps["draft"]
          )
            return (
              <span className={cx("selection-time")} title={arg.timeText}>
                {arg.timeText}
              </span>
            );
          const content = (
            <CalendarEventContent
              accessibleLabel={
                arg.event.extendedProps["draft"]
                  ? `Unsaved draft: ${arg.event.title}, ${arg.event.startStr}`
                  : arg.event.extendedProps["task"] && !arg.isMirror
                    ? taskLabel(
                        arg.event.extendedProps["task"],
                        arg.event.title,
                        arg.event.startStr,
                      )
                    : undefined
              }
              task={arg.event.extendedProps["task"]}
              focus={focus}
              defaultFocusMinutes={defaultFocusMinutes}
              onOpenFocus={onOpenFocus}
              title={arg.event.title}
              timeText={arg.timeText}
              priority={
                arg.event.extendedProps["task"]?.priority ??
                (arg.event.extendedProps["draft"]
                  ? (arg.event.extendedProps["priority"] ?? "medium")
                  : undefined)
              }
              compact={
                arg.event.allDay ||
                arg.view.type === "dayGridMonth" ||
                Boolean(
                  arg.event.start &&
                  arg.event.end &&
                  +arg.event.end - +arg.event.start <= 1800000,
                )
              }
              complete={arg.event.extendedProps["task"]?.status === "complete"}
              draft={Boolean(arg.event.extendedProps["draft"])}
              repeating={Boolean(arg.event.extendedProps["task"]?.seriesId)}
            />
          );
          return !arg.isMirror &&
            arg.event.allDay &&
            arg.view.type.startsWith("timeGrid") &&
            !arg.event.extendedProps["draft"] ? (
            <DayGridEvent>{content}</DayGridEvent>
          ) : (
            content
          );
        }}
        eventDidMount={(arg) => {
          if (arg.event.extendedProps["draft"]) {
            arg.el.setAttribute("role", "note");
            arg.el.setAttribute(
              "aria-label",
              `Unsaved draft: ${arg.event.title}, ${arg.event.startStr}`,
            );
            return;
          }
          // Selection mirrors are synthetic events with no persisted task.
          // Drag/resize mirrors must not become duplicate keyboard controls.
          if (arg.isMirror || !arg.event.extendedProps["task"]) return;
          arg.el.setAttribute("tabindex", "0");
          arg.el.setAttribute("role", "button");
          arg.el.setAttribute(
            "aria-label",
            taskLabel(
              arg.event.extendedProps["task"],
              arg.event.title,
              arg.event.startStr,
            ),
          );
        }}
      />
    </div>
  );
}
