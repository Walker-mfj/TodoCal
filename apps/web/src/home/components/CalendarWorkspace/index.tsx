"use client";
import { Collapsible } from "../../../shared/components/Collapsible";
import { Alert } from "../../../shared/components/Alert";
import { Button } from "../../../shared/components/Button";
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight, Inbox } from "lucide-react";
import { ProgressLegend } from "../../../features/calendar";
import { OrderedTasks } from "../TaskListPanel/orderedTasks";
import { ToastNotice } from "../../../shared/components/Toast";
import { errorMessage } from "../../../shared/api/apiClient";
import type {
  CalendarRange,
  Group,
  Task,
} from "../../../shared/api/domainTypes";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

export function CalendarWorkspace({
  owner,
  zone,
  children,
  calendar,
  unscheduled,
  dragTask,
  unscheduledOpen,
  setUnscheduledOpen,
  allGroups,
  taskActionsDisabled,
  complete,
  onTask,
  onCreate,
  onViewAll,
}: {
  owner: string;
  zone: string;
  children: ReactNode;
  calendar: {
    error: unknown;
    refetch: () => Promise<unknown>;
    data?: CalendarRange | undefined;
  };
  unscheduled: {
    error: unknown;
    data?: { items: Task[]; nextCursor?: string | null } | undefined;
  };
  dragTask: Task | null;
  unscheduledOpen: boolean;
  setUnscheduledOpen: (open: boolean) => void;
  allGroups: Group[];
  taskActionsDisabled: boolean;
  complete: (task: Task) => void | Promise<unknown>;
  onTask: (task: Task) => void;
  onCreate: () => void;
  onViewAll: () => void;
}) {
  const section = useRef<HTMLDetailsElement>(null);
  const preview = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!dragTask || taskActionsDisabled) return;
    const track = (event: MouseEvent | TouchEvent) => {
      if ("buttons" in event && !event.buttons) return;
      const point = "touches" in event ? event.touches[0] : event;
      if (!point) return;
      const hit = document.elementFromPoint(point.clientX, point.clientY);
      const panel = section.current;
      const inside = panel && hit && panel.contains(hit);
      if (inside && !panel.open && hit.closest("summary"))
        setUnscheduledOpen(true);
      const target = inside
        ? hit.closest<HTMLElement>("[data-unschedule-target]")
        : null;
      if (target === preview.current) return;
      preview.current?.removeAttribute("data-drop-preview");
      preview.current = target;
      preview.current?.setAttribute("data-drop-preview", dragTask.title);
    };
    document.addEventListener("mousemove", track, true);
    document.addEventListener("touchmove", track, true);
    return () => {
      document.removeEventListener("mousemove", track, true);
      document.removeEventListener("touchmove", track, true);
      preview.current?.removeAttribute("data-drop-preview");
      preview.current = null;
    };
  }, [dragTask, taskActionsDisabled, setUnscheduledOpen]);
  return (
    <>
      <div className={cx("calendar-card")}>
        {calendar.error ? (
          <Alert tone="error" className={cx("calendar-retry")} role="alert">
            <span>{errorMessage(calendar.error)}</span>
            <Button onClick={() => calendar.refetch()}>Retry calendar</Button>
          </Alert>
        ) : null}
        {children}
      </div>
      {!!calendar.data?.warnings.length && (
        <ToastNotice tone="warning">
          Some repeating tasks fall in a daylight-saving time gap and were
          skipped: {calendar.data.warnings.map((w) => w.date).join(", ")}.
        </ToastNotice>
      )}
      <footer className={cx("footer")}>
        <Collapsible
          ref={section}
          className={cx("unscheduled-section")}
          open={unscheduledOpen}
          onOpenChange={setUnscheduledOpen}
          summary={
            <>
              {!unscheduledOpen && <Inbox size={15} aria-hidden="true" />}
              Without a date{" "}
              <span>
                {unscheduled.data?.items.length || 0}
                {unscheduled.data?.nextCursor ? "+" : ""}
              </span>
            </>
          }
        >
          <div className={cx("list-toolbar")}>
            <p>Keep an idea here until you’re ready to make room.</p>
            <Button className={cx("view-all")} onClick={onViewAll}>
              View all <ArrowUpRight size={14} aria-hidden="true" />
            </Button>
          </div>
          <div className={cx("unscheduled-content")}>
            {unscheduled.error ? (
              <Alert tone="error">{errorMessage(unscheduled.error)}</Alert>
            ) : unscheduled.data?.items.length ? (
              <OrderedTasks
                key={owner}
                owner={owner}
                zone={zone}
                calendar
                items={unscheduled.data.items}
                groups={allGroups}
                disabled={taskActionsDisabled}
                complete={complete}
                onOpen={onTask}
              />
            ) : (
              <Button
                data-unschedule-target={!taskActionsDisabled || undefined}
                className={cx("empty-add")}
                onClick={onCreate}
              >
                + Capture a task, no date needed
              </Button>
            )}
          </div>
        </Collapsible>
        <ProgressLegend />
      </footer>
    </>
  );
}
