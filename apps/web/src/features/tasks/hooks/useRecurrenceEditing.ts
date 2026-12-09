"use client";
import { useOwnedQuery } from "../../auth";
import { taskSchedule } from "../../../shared/utils/taskSchedule";
import { useToday } from "../../../shared/hooks/useToday";
import type { Task } from "../../../shared/api/domainTypes";
import { useTaskSeries } from "./useTaskSeries";

export function useRecurrenceEditing(task: Task | undefined, zone: string) {
  const repeating = !!task?.seriesId;
  const series = useTaskSeries(task?.seriesId);
  // Snapshot tasks can predate finalization. Read current protection metadata.
  const detail = useOwnedQuery<Task>(
    "task",
    `/tasks/${task?.id ?? ""}`,
    repeating,
  );
  const currentTask = detail.data ?? task;
  const accountToday = useToday(zone);
  const seriesToday = useToday(series.data?.timezone || zone);
  const seriesScheduledDate =
    currentTask && series.data?.timezone
      ? taskSchedule(currentTask, series.data.timezone).scheduledDate
      : null;
  const unscheduled = repeating && !currentTask?.scheduledDate;
  const past =
    repeating &&
    !!(
      (currentTask?.scheduledDate &&
        currentTask.scheduledDate < accountToday) ||
      (seriesScheduledDate && seriesScheduledDate < seriesToday) ||
      (series.data?.timezone &&
        currentTask?.originalOccurrenceDate &&
        currentTask.originalOccurrenceDate < seriesToday)
    );
  const protectedTask = !!(
    detail.data?.hasHistoricalAttribution ||
    detail.data?.hasFocusSessions ||
    currentTask?.status === "complete" ||
    currentTask?.actualFocusSeconds
  );
  const known =
    !!series.data?.timezone &&
    detail.data?.hasHistoricalAttribution !== undefined &&
    detail.data?.hasFocusSessions !== undefined;
  const error = series.error || detail.error;
  const occurrenceOnly =
    repeating && (past || unscheduled || protectedTask || !!error);
  return {
    series,
    past,
    unscheduled,
    occurrenceOnly,
    checking: repeating && !occurrenceOnly && !known,
    error,
    retry: () => Promise.all([series.refetch(), detail.refetch()]),
  };
}
