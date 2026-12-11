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
import { Repeat2, X } from "lucide-react";
import { useRecurrenceEditing } from "../../hooks/useRecurrenceEditing";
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
  task?: Task | undefined;
  seed?: Partial<Draft> | undefined;
  disabled: boolean;
  execute: Execute;
  onSaved: (created?: Draft) => void;
  onClose: () => void;
  onDraftChange?: ((draft: Draft) => void) | undefined;
  onStateChange?: (state: { dirty: boolean; blocked: boolean }) => void;
}) {
  const confirm = useConfirm();
  const [scopePrompt, setScopePrompt] = useState(false);
  const [recurrenceNoticeDismissed, setRecurrenceNoticeDismissed] =
    useState(false);
  const recurrence = useRecurrenceEditing(task, zone);
  const { series, occurrenceOnly, checking } = recurrence;
  const seriesRule = series.data ?? null;
  const lastSeed = useRef(seed);
  const {
    draft,
    setDraft,
    baseline,
    setBaseline,
    planFocus,
    setPlanFocus,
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
    if (seriesRule) {
      // A restored or edited draft keeps the revision against which it was made.
      setSeriesRevision((previous) =>
        dirty && previous !== null ? previous : seriesRule.revision,
      );
    }
  }, [dirty, seriesRule, setSeriesRevision]);
  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, task?.id, onDraftChange]);

  useEffect(() => {
    onStateChange?.({ dirty, blocked: locked });
  }, [dirty, locked, onStateChange]);

  useEffect(() => {
    if (seed === lastSeed.current) return;
    lastSeed.current = seed;
    if (!seed || locked) return;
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
  }, [seed, task, locked, setDraft, setBaseline, setError, setFieldError]);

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
      disabled={busy}
      onClose={close}
    >
      {task?.seriesId && !recurrenceNoticeDismissed && (
        <Alert tone="info" as="div" icon={Repeat2}>
          <Button
            type="button"
            className={cx("icon-button dismiss-notice")}
            aria-label="Dismiss repeating task notice"
            onClick={() => setRecurrenceNoticeDismissed(true)}
          >
            <X size={16} aria-hidden="true" />
          </Button>
          {occurrenceOnly ? (
            <>
              <strong>
                Repeating task ·{" "}
                {recurrence.past ? "Past occurrence" : "This occurrence only"}
              </strong>
              <p>
                Changes will apply only to this occurrence.{" "}
                {recurrence.unscheduled
                  ? "Save a scheduled date for this occurrence first, then reopen it to update the repeat schedule."
                  : `To update the repeat schedule, edit a current or future occurrence${recurrence.past ? "." : " without completed, focused, or finalized history."}`}
              </p>
              {draft.cadence && (
                <p>
                  Saved repeat changes will not be applied to this occurrence.
                </p>
              )}
            </>
          ) : (
            "When saving, choose this occurrence or this and following occurrences."
          )}
        </Alert>
      )}
      <ValidatedForm
        fieldError={fieldError}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            if (checking && !pending) return;
            if (!pending)
              taskPayload(draft, zone, {
                unchangedSchedule: !!task && sameDraftSchedule(draft, baseline),
                editing: !!task,
                previousTask: task,
                recurrenceScope: occurrenceOnly ? "one" : undefined,
              });
            if (task?.seriesId && !pending && !occurrenceOnly)
              setScopePrompt(true);
            else await save();
          } catch (e) {
            if (e instanceof FieldError) setFieldError(e);
            else setError(errorMessage(e));
          }
        }}
      >
        <div className={cx("editor-fields")}>
          <Fieldset disabled={locked || disabled}>
            <TaskContentFields draft={draft} change={change} groups={groups} />
            <TaskScheduleFields draft={draft} change={change} zone={zone} />
            <TaskRecurrenceFields
              draft={draft}
              change={change}
              task={task}
              seriesRule={seriesRule}
              readOnly={occurrenceOnly || checking}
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
        </div>
        {recurrence.error && (
          <Alert tone="error" role="alert">
            Repeat settings could not be checked. You can save this occurrence
            only.
            <Button
              type="button"
              onClick={async () => {
                await recurrence.retry();
              }}
            >
              Retry repeat settings
            </Button>
          </Alert>
        )}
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
          className={cx("wide save-button")}
          disabled={busy || disabled || conflict || (checking && !pending)}
          loading={Boolean(busy)}
        >
          {retrying
            ? "Retry save"
            : occurrenceOnly
              ? "Save this occurrence"
              : task
                ? "Save changes"
                : "Create task"}
        </Button>
      </ValidatedForm>
      {scopePrompt && !occurrenceOnly && !checking && (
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
