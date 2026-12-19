"use client";
import { Alert } from "../../../../shared/components/Alert";
import { Checkbox } from "../../../../shared/components/Checkbox";
import { FormField } from "../../../../shared/components/FormField";
import { Button } from "../../../../shared/components/Button";

import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { PriorityBadge } from "../../../../shared/components/PriorityBadge";
import { Dialog } from "../../../../shared/components/Dialog";
import { Trash2 } from "lucide-react";
import { DateTime } from "luxon";
import {
  browserCompatibleTimezone,
  supportedBrowserTimezone,
} from "../../../../shared/utils/timezone";
import { useState } from "react";
import { SidebarPanel } from "../../../../shared/components/SidebarPanel";
import { useTaskSeries } from "../../hooks/useTaskSeries";
import { useDayReport } from "../../../analytics";
import { useOwnedQuery } from "../../../auth";
import {
  errorMessage,
  isDefinitiveRejection,
  type Execute,
} from "../../../../shared/api/apiClient";
import {
  useMutation,
  useQueryClient,
  useIsMutating,
} from "@tanstack/react-query";
import { taskMutationOptions, type TaskWrite } from "../../utils/taskMutation";
import { taskSchedule } from "../../../../shared/utils/taskSchedule";
import { dateLabel, today } from "../../../../shared/utils/dateUtils";
import { CompletionTimeForm } from "./completionTimeForm";
import {
  TaskRecurrenceDetails,
  TaskFocusHistory,
  type FocusHistory,
} from "./taskDetailSections";
import { type Task, type Group } from "../../../../shared/api/domainTypes";
import type { components } from "../../../../shared/api/apiTypes.generated";

export function TaskDetail({
  owner,
  task,
  historical,
  groups,
  execute,
  disabled,
  onClose,
  onEdit,
  onComplete,
  onDeleted,
  onStopped,
  onFocus,
  zone = "UTC",
  defaultFocusMinutes = 25,
}: {
  owner: string;
  task: Task;
  historical: boolean;
  groups: Group[];
  execute: Execute;
  disabled: boolean;
  onClose: () => void;
  onEdit: () => void | Promise<void>;
  onCurrent: () => void | Promise<void>;
  onComplete: (task: Task) => void | Promise<unknown>;
  onDeleted: (task: Task) => void;
  onStopped?: (seriesId: string, stoppedRevision: number) => void;
  onFocus?: () => void;
  zone?: string;
  defaultFocusMinutes?: number;
}) {
  const [deleteChoice, setDeleteChoice] = useState(false);
  const deletionPreview = useOwnedQuery<
    components["schemas"]["FollowingDeletionPreview"]
  >(
    "following-deletion-preview",
    `/tasks/${task.id}/following-deletion-preview`,
    deleteChoice && !!task.seriesId,
  );
  const completedCount = deletionPreview.data?.completedCount ?? 0;
  const needsCompletedConfirmation = completedCount > 0;
  const series = useTaskSeries(task.seriesId);
  const focus = useOwnedQuery<FocusHistory>(
    "task-focus",
    `/tasks/${task.id}/focus`,
  );
  const historicalDay = useDayReport(historical ? task.scheduledDate : null);
  const historicalEntry = historicalDay.data?.entries.find(
    (entry) => entry.task.id === task.id,
  );
  const scheduleZone = historical
    ? (historicalEntry?.timezone ?? historicalDay.data?.timezone)
    : zone;
  const compatibleScheduleZone = scheduleZone
    ? supportedBrowserTimezone(scheduleZone)
    : undefined;
  const schedule = taskSchedule(task, compatibleScheduleZone ?? undefined);
  const groupName = historical ? (
    historicalDay.isPending ? (
      <LoadingRegion label="Loading…">
        <Skeleton width={80} />
      </LoadingRegion>
    ) : historicalDay.error ? (
      "Unable to load historical group"
    ) : (
      historicalEntry?.groupName || "No group"
    )
  ) : (
    groups.find((group) => group.id === task.groupId)?.name || "No group"
  );
  const client = useQueryClient();
  const options = taskMutationOptions(owner, `detail:${task.id}`, execute);
  const mutation = useMutation(options);
  const busy = useIsMutating({ mutationKey: options.mutationKey }) > 0;
  const uncertain = mutation.isError && !isDefinitiveRejection(mutation.error);
  const retrying = mutation.isPending && mutation.variables.retry;
  const actions = usePendingAction();
  function submit(write: TaskWrite) {
    if (disabled || client.isMutating({ mutationKey: options.mutationKey }))
      return;
    mutation.mutate(
      write,
      write.onConfirmed ? { onSuccess: write.onConfirmed } : undefined,
    );
  }
  function save(
    path: string,
    method: TaskWrite["method"],
    body: TaskWrite["body"],
    onConfirmed: () => void,
  ) {
    if (!uncertain)
      submit({ path, method, body, key: crypto.randomUUID(), onConfirmed });
  }

  const [stopped, setStopped] = useState(false);
  const [confirmCompleted, setConfirmCompleted] = useState(false);
  const locked = disabled || busy || uncertain;
  const seriesZone = series.data?.timezone ?? zone;
  const compatibleSeriesZone = supportedBrowserTimezone(seriesZone);
  const stopDate = compatibleSeriesZone ? today(compatibleSeriesZone) : null;
  const timestamp = (value: string) =>
    DateTime.fromISO(value)
      .setZone(browserCompatibleTimezone(zone))
      .toFormat("MMM d, yyyy HH:mm");
  const remove = () => {
    setDeleteChoice(false);
    save(
      `/tasks/${task.id}`,
      "DELETE",
      { expectedRevision: task.revision },
      () => onDeleted(task),
    );
  };
  const stop = () => {
    if (
      !task.seriesId ||
      !stopDate ||
      !deletionPreview.data ||
      deletionPreview.isFetching ||
      deletionPreview.error
    )
      return;
    const seriesId = task.seriesId,
      revision = deletionPreview.data.seriesRevision;
    setDeleteChoice(false);
    save(
      `/tasks/${task.id}`,
      "DELETE",
      {
        expectedRevision: task.revision,
        scope: "following",
        expectedSeriesRevision: revision,
        confirmCompleted: needsCompletedConfirmation && confirmCompleted,
      },
      () => {
        setStopped(true);
        onStopped?.(seriesId, revision + 1);
      },
    );
  };
  return (
    <SidebarPanel
      className={cx("task-detail")}
      title={task.title}
      label={historical ? "Historical task details" : "Task details"}
      eyebrow={historical ? "HISTORICAL TASK" : "TASK DETAILS"}
      closeLabel="Close details"
      onClose={onClose}
      disabled={busy}
    >
      <div className={cx("detail-content")}>
        <PriorityBadge priority={task.priority} />
        <p className={cx("description")}>
          {task.description || "No description added."}
        </p>
        {compatibleScheduleZone === null && (
          <p role="status">
            Showing the saved schedule in {scheduleZone}. Update your browser
            for timezone calculations.
          </p>
        )}
        {!compatibleSeriesZone && (
          <p role="status">
            This browser does not support recurrence timezone {seriesZone}.
            Update your browser to delete this and following occurrences.
          </p>
        )}
        <dl>
          <dt>Status</dt>
          <dd>{task.status === "complete" ? "Complete" : "To do"}</dd>
          <dt>Group</dt>
          <dd>{groupName}</dd>
          <dt>Scheduled Time</dt>
          <dd>
            {schedule.scheduledDate
              ? dateLabel(schedule.scheduledDate)
              : "Unscheduled"}
            <br />
            {schedule.startTime ? (
              <>
                {schedule.startTime}–
                {schedule.scheduledEndDate &&
                  schedule.scheduledEndDate !== schedule.scheduledDate &&
                  `${dateLabel(schedule.scheduledEndDate)} · `}
                {schedule.endTime}
                {scheduleZone && ` · ${scheduleZone}`}
              </>
            ) : (
              "Untimed"
            )}
          </dd>
          <dt>Completed at</dt>
          <dd>
            {task.completedAt ? timestamp(task.completedAt) : "Not completed"}
          </dd>
          <dt>Planned Focus Time</dt>
          <dd>
            {task.estimatedPomodoros
              ? `${task.estimatedPomodoros} × ${task.focusMinutes || defaultFocusMinutes} min = ${task.estimatedPomodoros * (task.focusMinutes || defaultFocusMinutes)} min`
              : "No focus goal"}
          </dd>
          <dt>Actual Focus Time</dt>
          <dd>
            {focus.isPending ? (
              <LoadingRegion label="Loading…">
                <Skeleton width={80} />
              </LoadingRegion>
            ) : focus.error ? (
              "Unable to load focus time"
            ) : (
              `${Math.round(((focus.data?.actualFocusSeconds ?? task.actualFocusSeconds ?? 0) / 60) * 10) / 10} min`
            )}
          </dd>
        </dl>
        <small>
          Scheduled time, planned focus and actual focus are separate. Focus
          progress does not complete the task.
        </small>
        {historical && (
          <Alert tone="info">
            Changes update this day and its Analytics after saving.
          </Alert>
        )}
        <div className={cx("button-stack")}>
          <Button
            color="primary"
            variant="solid"
            disabled={locked}
            onClick={() => actions.run("complete", () => onComplete(task))}
            loading={Boolean(actions.isPending("complete"))}
          >
            {task.status === "complete" ? "Mark incomplete" : "Mark complete"}
          </Button>
          <Button disabled={locked} onClick={onEdit}>
            Edit task
          </Button>
          {onFocus && (
            <Button disabled={locked} onClick={onFocus}>
              Focus on this task
            </Button>
          )}
        </div>
        {task.status === "complete" && (
          <CompletionTimeForm
            key={JSON.stringify([task.id, task.completedAt, zone])}
            task={task}
            zone={zone}
            locked={locked}
            saving={
              mutation.isPending &&
              !retrying &&
              mutation.variables.method === "POST"
            }
            onSave={(completedAt) =>
              save(
                `/tasks/${task.id}/completion`,
                "POST",
                {
                  complete: true,
                  completedAt,
                  expectedRevision: task.revision,
                },
                onClose,
              )
            }
          />
        )}
        {task.seriesId && (
          <TaskRecurrenceDetails
            series={series}
            zone={zone}
            stopped={stopped}
            stopDate={stopDate ?? undefined}
          />
        )}
        <TaskFocusHistory focus={focus} zone={zone} />
        {mutation.isError && (
          <Alert tone="error" role="alert">
            {errorMessage(mutation.error)}
          </Alert>
        )}
        <Button
          color="danger"
          className={cx("wide")}
          disabled={locked}
          onClick={() => {
            setConfirmCompleted(false);
            if (task.seriesId) setDeleteChoice(true);
            else remove();
          }}
          loading={
            mutation.isPending &&
            !retrying &&
            mutation.variables.method === "DELETE"
          }
        >
          Delete task
        </Button>
        {(uncertain || retrying) && (
          <Button
            disabled={disabled || busy}
            onClick={() => {
              if (uncertain) submit({ ...mutation.variables, retry: true });
            }}
            loading={Boolean(retrying)}
          >
            Retry request
          </Button>
        )}
        {deleteChoice && (
          <Dialog
            title="Delete repeating task"
            icon={Trash2}
            destructive
            onDismiss={() => setDeleteChoice(false)}
            description="Choose what to remove. Your Focus history will be kept."
            actions={
              <>
                <Button color="danger" disabled={locked} onClick={remove}>
                  Delete this occurrence
                </Button>
                <Button
                  color="danger"
                  disabled={
                    locked ||
                    !stopDate ||
                    !series.data ||
                    !!series.data.stoppedAfter ||
                    stopped ||
                    !deletionPreview.data ||
                    deletionPreview.isFetching ||
                    !!deletionPreview.error ||
                    (needsCompletedConfirmation && !confirmCompleted) ||
                    !task.originalOccurrenceDate ||
                    task.originalOccurrenceDate < stopDate
                  }
                  onClick={stop}
                >
                  This and following
                </Button>
              </>
            }
          >
            <p>
              <strong>Delete this occurrence</strong> removes only this task.
            </p>
            <p>
              <strong>This and following</strong> removes this task and future
              repetitions starting{" "}
              {dateLabel(
                task.originalOccurrenceDate ||
                  task.scheduledDate ||
                  stopDate ||
                  "",
              )}{" "}
              ({seriesZone}).
            </p>
            {deletionPreview.isFetching && (
              <p>
                <LoadingRegion
                  label="Checking affected occurrences…"
                  layout="block"
                >
                  <SkeletonStack>
                    <Skeleton width="70%" height={20} />
                    <Skeleton width="95%" height={14} />
                  </SkeletonStack>
                </LoadingRegion>
              </p>
            )}
            {deletionPreview.error && (
              <Alert tone="error" role="alert">
                Unable to check affected occurrences.{" "}
                <Button onClick={() => deletionPreview.refetch()}>
                  Retry deletion preview
                </Button>
              </Alert>
            )}
            {needsCompletedConfirmation && (
              <>
                <p>
                  This will hide {completedCount} completed{" "}
                  {completedCount === 1 ? "occurrence" : "occurrences"} from the
                  calendar and keep the completion history.
                </p>
                <FormField
                  layout="checkbox"
                  label="Include completed future occurrences"
                >
                  <Checkbox
                    checked={confirmCompleted}
                    onChange={(event) =>
                      setConfirmCompleted(event.target.checked)
                    }
                  />
                </FormField>
              </>
            )}
            <p>
              Tasks originally scheduled in the past can only be deleted
              individually. You can undo the deletion until the task or series
              changes.
            </p>
            {series.error && (
              <Alert tone="error" role="alert">
                Unable to load repeat details. Close and reopen to retry.
              </Alert>
            )}
          </Dialog>
        )}
      </div>
    </SidebarPanel>
  );
}
