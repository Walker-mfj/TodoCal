"use client";
import { Button } from "../../../../shared/components/Button";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import {
  useState,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type CSSProperties,
} from "react";
import { useConfirm } from "../../../../shared/components/AppDialog";
import { Pause, Play, Repeat2 } from "lucide-react";
import { PriorityBadge } from "../../../../shared/components/PriorityBadge";
import type { Task } from "../../../../shared/api/domainTypes";
import { taskFocusPlan, useRemaining, type FocusView } from "../../../focus";

type CardTask = Task & {
  focusMinutes?: number | null;
  actualFocusSeconds?: number;
  recurrenceCadence?: string | null;
  recurrenceIntervalDays?: number | null;
};
export function CalendarEventContent({
  title,
  accessibleLabel,
  timeText,
  priority,
  compact: requestedCompact,
  complete,
  draft,
  repeating,
  task,
  focus,
  defaultFocusMinutes = 25,
  onOpenFocus,
  onOpenTask,
}: {
  title: string;
  accessibleLabel?: string | undefined;
  timeText: string;
  priority?: Task["priority"];
  compact: boolean;
  complete: boolean;
  draft: boolean;
  repeating: boolean;
  task?: CardTask;
  focus?: FocusView;
  defaultFocusMinutes?: number;
  onOpenFocus?: () => void;
  onOpenTask?: (keyboard: boolean) => void;
}) {
  const content = useRef<HTMLDivElement>(null);
  const [shortCard, setShortCard] = useState(false);
  const compact = requestedCompact || shortCard;
  useLayoutEffect(() => {
    const element = content.current;
    if (requestedCompact || !element?.closest(".fc-timegrid-event")) return;
    // Two rows need 14px + 13px, their 3px gap and 6px vertical padding.
    // Measure the rendered segment: duration alone misses short/resized cards.
    const measure = () => setShortCard(element.clientHeight < 36);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [requestedCompact]);
  useLayoutEffect(() => {
    if (accessibleLabel && !onOpenTask)
      content.current
        ?.closest(".fc-event")
        ?.setAttribute("aria-label", accessibleLabel);
  }, [accessibleLabel, onOpenTask]);
  const confirm = useConfirm();
  const minutes = task?.focusMinutes || defaultFocusMinutes;
  const planned = task?.estimatedPomodoros || 0;
  const active = focus?.active;
  const own = !!task && active?.taskId === task.id && active.kind === "focus";
  // Only the event that owns the running session ticks; every other
  // event passes null here and stays static.
  const remaining = useRemaining(own ? active : null, focus?.receivedAt ?? 0);
  const { scheduled, planSeconds } = taskFocusPlan(task, defaultFocusMinutes);
  const elapsed = own ? Math.max(0, active.targetSeconds - remaining) : 0;
  const finished = task?.finishedFocusSeconds ?? task?.actualFocusSeconds ?? 0;
  const actual = own ? finished + elapsed : (task?.actualFocusSeconds ?? 0);
  const units = planSeconds ? actual / planSeconds : 0;
  const count = Math.max(planned, Math.ceil(units));
  const label = scheduled
    ? `${Math.round(actual / 60)} min focused · ${scheduled} min scheduled`
    : `${Math.round(actual / 60)}${planned ? ` / ${planned * minutes}` : ""} min focus`;
  const canStart = !!task && task.status !== "complete" && !draft;
  const action = own
    ? active.status === "paused"
      ? "Resume"
      : "Pause"
    : "Start";
  const time = `${Math.floor(remaining / 60)
    .toString()
    .padStart(2, "0")}:${(remaining % 60).toString().padStart(2, "0")}`;
  const recurrence =
    task?.recurrenceCadence === "daily"
      ? "Daily"
      : task?.recurrenceCadence === "weekly"
        ? "Weekly"
        : task?.recurrenceIntervalDays
          ? `Every ${task.recurrenceIntervalDays}d`
          : "Repeating";
  const repeatIndicator = repeating && (
    <span
      className={cx("event-repeat")}
      aria-label={recurrence}
      title={recurrence}
    >
      <Repeat2 size={12} aria-hidden="true" />
      {!compact && <span>{recurrence}</span>}
    </span>
  );
  const main = (
    <>
      {priority && <PriorityBadge priority={priority} compact />}
      {complete && (
        <span className={cx("event-done")} aria-label="Completed">
          ✓
        </span>
      )}
      <span className={cx("event-title")}>{title}</span>
      {count > 0 && (
        <span className={cx("focus-clocks")} aria-label={label} title={label}>
          {Array.from({ length: Math.min(5, count) }, (_, i) => {
            const fill = Math.min(1, Math.max(0, units - i));
            return (
              <span
                key={i}
                className={cx("focus-stopwatch")}
                data-fill={fill}
                aria-hidden="true"
              >
                <span
                  style={
                    {
                      "--clock-fill": `${fill * 360}deg`,
                      "--clock-hand":
                        fill > 0.5
                          ? "var(--color-event-clock-hand)"
                          : "currentColor",
                    } as CSSProperties
                  }
                />
              </span>
            );
          })}
          {count > 5 && (
            <small className={cx("focus-clock-overflow")} aria-hidden="true">
              +{count - 5}
            </small>
          )}
          {count > 3 && (
            <small className={cx("focus-clock-mid-count")} aria-hidden="true">
              +{count - 3}
            </small>
          )}
          {count > 2 && (
            <small
              className={cx("focus-clock-narrow-count")}
              aria-hidden="true"
            >
              +{count - 1}
            </small>
          )}
        </span>
      )}
      {draft && <span className={cx("draft-badge")}>Draft</span>}
    </>
  );
  const stop = (event: { stopPropagation: () => void }) =>
    event.stopPropagation();
  return (
    <div
      ref={content}
      className={cx(
        `event-content calendar-task-content focus-card${compact ? " compact" : ""}${own ? " focus-active" : ""}${focus && canStart ? " focus-available" : ""}`,
      )}
      title={`${timeText} ${title}`}
    >
      {onOpenTask ? (
        <Button
          className={cx("focus-card-main")}
          type="button"
          aria-label={accessibleLabel}
          onClick={(event) => onOpenTask(event.detail === 0)}
        >
          {main}
        </Button>
      ) : (
        <div className={cx("focus-card-main")}>{main}</div>
      )}
      {compact ? (
        repeatIndicator
      ) : (
        <div className={cx("focus-card-footer")}>
          <span className={cx("focus-card-time")}>{own ? time : timeText}</span>
          {!own && count > 0 && (
            <span className={cx("focus-card-focus-label")}>· {label}</span>
          )}
          {repeatIndicator}
        </div>
      )}
      {focus && (own || canStart) && (
        <div
          className={cx("quick-focus fc-event-no-drag")}
          onPointerDownCapture={(event) => {
            // Preserve the action target instead of letting the enclosing
            // calendar anchor take pointer focus or initiate a native drag.
            event.preventDefault();
            event.stopPropagation();
            (event.target as Element).closest("button")?.focus();
          }}
          onMouseDownCapture={stop}
          onTouchStartCapture={stop}
          onClick={stop}
          onKeyDown={stop}
          onKeyUp={stop}
        >
          {own && compact && (
            <span className={cx("quick-focus-time")}>{time}</span>
          )}
          <Button
            type="button"
            disabled={focus.blocked}
            aria-label={`${action} focus for ${title}${own ? "" : ` · ${minutes} min`}`}
            title={`${action} focus${own ? "" : ` · ${minutes} min`}`}
            onClick={async () => {
              if (own) {
                const change = focus.change(
                  active.status === "paused" ? "resume" : "pause",
                );
                if (active.status === "paused") onOpenFocus?.();
                return change;
              } else if (active) {
                const session =
                  active.taskTitle ||
                  (active.kind === "focus" ? "Free focus" : "Break");
                const openTimer = await confirm(
                  `End the current session for ${session} before starting another task.`,
                  {
                    title: "Session in progress",
                    confirmLabel: "Open current timer",
                    cancelLabel: "Dismiss",
                  },
                );
                if (openTimer) onOpenFocus?.();
              } else if (task) {
                const start = focus.start("focus", task.id, minutes);
                onOpenFocus?.();
                return start;
              }
            }}
          >
            {own && active.status === "running" ? (
              <Pause size={13} aria-hidden="true" />
            ) : (
              <Play size={13} aria-hidden="true" />
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

// FullCalendar measures every day-grid row before showing the first few.
// Leave only the compact row's footprint in hidden overflow slots.
export function DayGridEvent({ children }: { children: ReactNode }) {
  const slot = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    if (shown) return;
    const harness = slot.current?.closest<HTMLElement>(
      ".fc-daygrid-event-harness",
    );
    if (!harness || harness.style.visibility !== "hidden") {
      setShown(true);
      return;
    }
    const observer = new MutationObserver(() => {
      if (harness.style.visibility === "hidden") return;
      observer.disconnect();
      setShown(true);
    });
    observer.observe(harness, { attributes: true, attributeFilter: ["style"] });
    return () => observer.disconnect();
  }, [shown]);
  return shown ? (
    children
  ) : (
    <div
      ref={slot}
      className={cx("focus-card calendar-task-content compact event-slot")}
      aria-hidden="true"
    />
  );
}
