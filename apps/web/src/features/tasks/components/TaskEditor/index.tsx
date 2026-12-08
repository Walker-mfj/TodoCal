"use client";
import { Alert } from "../../../../shared/components/Alert";
import { Fieldset } from "../../../../shared/components/Fieldset";
import { Button } from "../../../../shared/components/Button";

import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { SidebarPanel } from "../../../../shared/components/SidebarPanel";
import { useConfirm } from "../../../../shared/components/AppDialog";
import { sessionStore } from "../../../../shared/utils/sessionStorage";
import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { useEffect, useRef, useState } from "react";
import { Repeat2 } from "lucide-react";
import { useTaskSeries } from "../../hooks/useTaskSeries";
import { errorMessage } from "../../../../shared/api/apiClient";
import {
  FieldError,
  sameDraftSchedule,
  taskPayload,
} from "../../utils/taskPayload";
import { type Draft } from "../../types/taskTypes";
import { type Task, type Group } from "../../../../shared/api/domainTypes";
import type { Execute } from "../../../../shared/api/apiClient";
import { useTaskDraft } from "../../hooks/useTaskDraft";
import { useTaskSave } from "../../hooks/useTaskSave";
import {
  TaskContentFields,
  TaskScheduleFields,
  TaskRecurrenceFields,
  TaskFocusFields,
} from "./taskEditorFields";
import { RecurrenceScopeDialog } from "./recurrenceScopeDialog";
export function TaskEditor({
  owner,
  zone,
  groups,
  task,
  seed,
  disabled,
  execute,
  onSaved,
  onClose,
  onStateChange,
  onDraftChange,
  defaultFocusMinutes = 25,
}: {
  defaultFocusMinutes?: number;
  owner: string;
  zone: string;
  groups: Group[];
  task?: Task;
  seed?: Partial<Draft>;
  disabled: boolean;
  execute: Execute;
  onSaved: (created?: Draft) => void;
  onClose: () => void;
  onDraftChange?: (draft: Draft) => void;
  onStateChange?: (state: { dirty: boolean; blocked: boolean }) => void;
}) {
  const confirm = useConfirm();
  const [scopePrompt, setScopePrompt] = useState(false);
  const series = useTaskSeries(task?.seriesId);
  const seriesRule = series.data ?? null;
  const lastSeed = useRef(seed);
  const {
    draft,
    setDraft,
    baseline,
    setBaseline,
    planFocus,
    setPlanFocus,
    ready,
    baseRevision,
    slot,
    seriesRevision,
    setSeriesRevision,
    storageKey,
    dirty: edited,
  } = useTaskDraft({ owner, task, zone, seed, defaultFocusMinutes });
  const {
    save,
    pending,
    unreadable,
    busy,
    retrying,
    error,
    setError,
    conflict,
    fieldError,
    setFieldError,
  } = useTaskSave({
    owner,
    task,
    draft,
    baseline,
    zone,
    baseRevision,
    seriesRevision,
    seriesRule,
    slot,
    execute,
    onSaved,
    setScopePrompt,
  });
  const locked = busy || pending || unreadable;
  const dirty = edited || pending || unreadable;
  useEffect(() => {
    if (ready && seriesRule) {
      // A restored or edited draft keeps the revision against which it was made.
      setSeriesRevision((previous) =>
        dirty && previous !== null ? previous : seriesRule.revision,
      );
    }
  }, [dirty, ready, seriesRule, setSeriesRevision]);
  useEffect(() => {
    if (ready) onDraftChange?.(draft);
  }, [draft, task?.id, ready, onDraftChange]);

  useEffect(() => {
    onStateChange?.({ dirty, blocked: locked });
  }, [dirty, locked, onStateChange]);

  useEffect(() => {
    if (seed === lastSeed.current) return;
    lastSeed.current = seed;
    if (!ready || !seed || locked) return;
    const schedule = {
      scheduledDate: seed.scheduledDate || "",
      scheduledEndDate: seed.scheduledEndDate || "",
      startTime: seed.startTime || "",
      endTime: seed.endTime || "",
    };
    setDraft((previous) => ({ ...previous, ...schedule }));
    // Picking the initial slot is not an edit to the task's content.
    if (!task) setBaseline((previous) => ({ ...previous, ...schedule }));
    setError("");
    setFieldError(null);
  }, [
    seed,
    ready,
    task,
    locked,
    setDraft,
    setBaseline,
    setError,
    setFieldError,
  ]);

  const change = (key: keyof Draft, value: string | number) => {
    setDraft((d) => ({
      ...d,
      [key]:
        key === "scheduledEndDate" && value === d.scheduledDate ? "" : value,
      ...((key === "startTime" && !value && !d.endTime) ||
      (key === "endTime" && !value && !d.startTime)
        ? { scheduledEndDate: "" }
        : {}),
      ...(key === "cadence" &&
      value === "interval" &&
      d.intervalDays === undefined
        ? {
            intervalDays:
              seriesRule?.cadence === "interval" ? seriesRule.intervalDays : 2,
          }
        : {}),
    }));
    setError("");
    setFieldError(null);
  };
  const close = async () => {
    if (
      dirty &&
      !(await confirm("Unsaved changes will be discarded.", {
        title: "Discard unsaved changes?",
        confirmLabel: "Discard changes",
        destructive: true,
        cancelLabel: "Keep editing",
      }))
    )
      return;
    sessionStore.removeItem(storageKey);
    onClose();
  };
  return (
    <SidebarPanel
      className={cx("task-editor")}
      label={task ? "Edit task" : "New task"}
      title={task ? "Edit task" : "New task"}
      eyebrow={task ? "TASK DETAILS" : "MAKE A LITTLE ROOM"}
      closeLabel="Close editor"
      disabled={busy || !ready}
      onClose={close}
    >
      {task?.seriesId && (
        <Alert tone="info">
          <Repeat2 size={14} /> When saving, choose this occurrence or all
          current and future occurrences.
        </Alert>
      )}
      <ValidatedForm
        fieldError={fieldError}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            if (!pending)
              taskPayload(draft, zone, {
                unchangedSchedule: !!task && sameDraftSchedule(draft, baseline),
                editing: !!task,
                previousTask: task,
              });
            if (task?.seriesId && !pending) setScopePrompt(true);
            else await save();
          } catch (e) {
            if (e instanceof FieldError) setFieldError(e);
            else setError(errorMessage(e));
          }
        }}
      >
        <Fieldset disabled={locked || disabled || !ready}>
          <TaskContentFields draft={draft} change={change} groups={groups} />
          <TaskScheduleFields draft={draft} change={change} zone={zone} />
          <TaskRecurrenceFields
            draft={draft}
            change={change}
            task={task}
            seriesRule={seriesRule}
          />
          <TaskFocusFields
            draft={draft}
            change={change}
            planFocus={planFocus}
            defaultFocusMinutes={defaultFocusMinutes}
            onPlanFocusChange={(checked) => {
              setError("");
              setPlanFocus(checked);
              setDraft((d) => ({
                ...d,
                estimatedPomodoros: checked ? "1" : "",
                focusMinutes: checked
                  ? d.focusMinutes || String(defaultFocusMinutes)
                  : "",
              }));
              setFieldError(null);
            }}
          />
        </Fieldset>
        {error && (
          <Alert tone="error" role="alert">
            {error}
          </Alert>
        )}
        {pending && !busy && (
          <Alert tone="info">
            This save has not been confirmed. Retry the same request to avoid
            duplicates.
          </Alert>
        )}
        {conflict && (
          <Button
            type="button"
            onClick={async () => {
              const stored = sessionStore.getItem(storageKey);
              if (
                (await confirm("Replace this draft with the latest task?", {
                  title: "Discard local changes?",
                  confirmLabel: "Discard and reload",
                  destructive: true,
                })) &&
                sessionStore.getItem(storageKey) === stored
              ) {
                sessionStore.removeItem(storageKey);
                onSaved();
              }
            }}
          >
            Discard draft and reload
          </Button>
        )}
        <Button
          color="primary"
          variant="solid"
          className={cx("wide")}
          disabled={busy || disabled || conflict || !ready}
          loading={Boolean(busy)}
        >
          {retrying ? "Retry save" : task ? "Save changes" : "Create task"}
        </Button>
      </ValidatedForm>
      {scopePrompt && (
        <RecurrenceScopeDialog
          task={task}
          draft={draft}
          seriesRevision={seriesRevision}
          seriesError={series.error ? errorMessage(series.error) : ""}
          onDismiss={() => setScopePrompt(false)}
          onSave={(scope) => save(scope)}
        />
      )}
    </SidebarPanel>
  );
}
