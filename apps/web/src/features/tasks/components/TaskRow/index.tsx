"use client";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";
import { Button } from "../../../../shared/components/Button";

import { PriorityBadge } from "../../../../shared/components/PriorityBadge";
import { useEffect, useRef, type ReactNode } from "react";
import { handleBackgroundTask } from "../../../../shared/utils/handleBackgroundTask";
import { Check, Eye, EyeOff, Repeat2 } from "lucide-react";
import { supportedBrowserTimezone } from "../../../../shared/utils/timezone";
import { recurrenceSummary } from "../../utils/recurrenceSummary";
import { taskSchedule } from "../../../../shared/utils/taskSchedule";
import type { Task, Group } from "../../../../shared/api/domainTypes";
export function TaskRow({
  task,
  zone,
  groups = [],
  historical = false,
  reorderHandle,
  summarizeSeries = false,
  hiddenView = false,
  setListVisibility,
  showSchedule = true,
  onOpen,
  onComplete,
  disabled = false,
  draggable = false,
}: {
  task: Task;
  zone?: string;
  groups?: Group[];
  historical?: boolean;
  reorderHandle?: ReactNode;
  hiddenView?: boolean;
  setListVisibility?:
    | ((task: Task, hide: boolean) => Promise<void>)
    | undefined;
  summarizeSeries?: boolean;
  showSchedule?: boolean;
  onOpen: () => void | Promise<void>;
  onComplete?: (task: Task) => void | Promise<unknown>;
  disabled?: boolean;
  draggable?: boolean;
}) {
  const compatibleZone = zone ? supportedBrowserTimezone(zone) : undefined;
  const canDrag = draggable && !disabled && compatibleZone !== null;
  const actions = usePendingAction();
  const element = useRef<HTMLDivElement>(null);
  const wasScheduleDrag = useRef(false);
  useEffect(() => {
    if (!canDrag || !element.current) return;
    const row = element.current;
    const controller = new AbortController();
    handleBackgroundTask(
      import("@fullcalendar/interaction").then(({ Draggable }) => {
        if (controller.signal.aborted) return;
        const drag = new Draggable(row, {
          itemSelector: ".task-open",
          longPressDelay: 200,
          minDistance: 5,
          eventData: () => ({
            title: task.title,
            duration: "00:30:00",
            extendedProps: { task },
          }),
        });
        const finishDrag = () => row.removeAttribute("data-schedule-drag");
        drag.dragging.emitter.on("pointerdown", () => {
          wasScheduleDrag.current = false;
        });
        drag.dragging.emitter.on("dragstart", () => {
          wasScheduleDrag.current = true;
          row.setAttribute("data-schedule-drag", "");
        });
        drag.dragging.emitter.on("dragend", finishDrag);
        controller.signal.addEventListener(
          "abort",
          () => {
            finishDrag();
            drag.destroy();
          },
          { once: true },
        );
      }),
    );
    return () => controller.abort();
  }, [task, canDrag]);
  const schedule = taskSchedule(task, compatibleZone ?? undefined);
  const group = groups.find((g) => g.id === task.groupId);
  return (
    <div
      ref={element}
      className={cx(
        `task-row ${summarizeSeries ? "list-row" : ""} ${task.status === "complete" ? "completed" : ""}`,
      )}
    >
      {reorderHandle}
      {onComplete && !historical ? (
        <Button
          className={cx("complete-button")}
          aria-label={`${task.status === "complete" ? "Reopen" : "Complete"} ${task.title}`}
          disabled={disabled}
          onClick={() => actions.run("complete", () => onComplete(task))}
          loading={actions.isPending("complete")}
          icon={task.status === "complete" && <Check size={14} />}
          spinnerSize={14}
        />
      ) : (
        <span className={cx("task-status")}>
          {task.status === "complete" ? "✓" : "○"}
        </span>
      )}
      <Button
        className={cx("task-open")}
        title={
          canDrag
            ? "Drag to schedule; or open task to edit its date"
            : undefined
        }
        onClick={(event) => {
          if (!canDrag || event.detail === 0 || !wasScheduleDrag.current)
            return onOpen();
        }}
      >
        <strong>{task.title}</strong>
        {(showSchedule || group || summarizeSeries) && (
          <span className={cx("task-meta")}>
            {showSchedule && (
              <span>
                {schedule.scheduledDate || "Unscheduled"}
                {schedule.startTime && (
                  <>
                    {" · "}
                    {schedule.startTime}–
                    {schedule.scheduledEndDate !== schedule.scheduledDate &&
                      `${schedule.scheduledEndDate} · `}
                    {schedule.endTime}
                  </>
                )}
                {summarizeSeries &&
                  task.recurrenceCadence &&
                  ` · ${recurrenceSummary(task.recurrenceCadence, task.recurrenceIntervalDays ?? undefined)}`}
                {summarizeSeries &&
                  !!task.overdueOccurrences &&
                  ` · ${task.overdueOccurrences} overdue`}
                {compatibleZone === null &&
                  ` · Saved schedule (${zone}); update your browser for timezone calculations.`}
              </span>
            )}
            {(group || (summarizeSeries && !task.groupId)) && (
              <span
                className={cx("task-group")}
                title={group?.name ?? "No group"}
              >
                <i
                  aria-hidden="true"
                  style={{ backgroundColor: group?.color }}
                />
                {group?.name ?? "No group"}
              </span>
            )}
          </span>
        )}
      </Button>
      {task.status === "complete" && (
        <span className={cx("completed-label")}>Completed</span>
      )}
      {task.seriesId && <Repeat2 size={14} aria-label="Repeating" />}
      {setListVisibility && (
        <Button
          className={cx("visibility-button")}
          aria-label={`${hiddenView ? "Show" : "Hide"} ${task.title}`}
          title={hiddenView ? "Show in task list" : "Hide from task list"}
          disabled={disabled}
          loading={actions.isPending("visibility")}
          onClick={() =>
            actions.run("visibility", () =>
              setListVisibility(task, !hiddenView),
            )
          }
          spinnerSize={14}
          icon={hiddenView ? <Eye size={14} /> : <EyeOff size={14} />}
        >
          <span className={cx("visibility-label")}>
            {hiddenView ? "Show" : "Hide"}
          </span>
        </Button>
      )}
      <PriorityBadge priority={task.priority} />
    </div>
  );
}
