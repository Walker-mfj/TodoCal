"use client";
import { hashKey } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  errorMessage,
  type Execute,
} from "../../../shared/api/apiClient";
import {
  useDurableMutation,
  type CommandSlot,
} from "../../../shared/hooks/useDurableMutation";
import {
  FieldError,
  sameDraftSchedule,
  taskPayload,
} from "../utils/taskPayload";
import type { Draft } from "../types/taskTypes";
import type { Task, RecurrenceRule } from "../../../shared/api/domainTypes";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import { finishSubmittedDraft, type DraftSnapshot } from "./useTaskDraft";

function serverFieldError(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const message = error.message;
  const field = /title/i.test(message)
    ? "title"
    : /description/i.test(message)
      ? "description"
      : /priority/i.test(message)
        ? "priority"
        : /focus.*minutes|focus duration/i.test(message)
          ? "focusMinutes"
          : /pomodoro/i.test(message)
            ? "estimatedPomodoros"
            : /deadline/i.test(message)
              ? "deadline"
              : /scheduled end date/i.test(message)
                ? "scheduledEndDate"
                : /end time|end must|both start/i.test(message)
                  ? "endTime"
                  : /local time|HH:mm/i.test(message)
                    ? "startTime"
                    : /date|daily plan/i.test(message)
                      ? "scheduledDate"
                      : null;

  return field ? new FieldError(field, message) : null;
}

export function useTaskSave({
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
}: {
  owner: string;
  task?: Task | undefined;
  draft: Draft;
  baseline: Draft;
  zone: string;
  baseRevision?: number | undefined;
  seriesRevision: number | null;
  seriesRule: RecurrenceRule | null;
  slot: CommandSlot;
  execute: Execute;
  onSaved: (created?: Draft) => void;
  setScopePrompt: (open: boolean) => void;
}) {
  const recoveryDraft = useRef(draft);
  const [localError, setLocalError] = useState("");
  const [localField, setFieldError] = useState<FieldError | null>(null);
  function buildRequest(
    {
      draft,
      baseline: originalBaseline,
      baseRevision,
      seriesRevision,
    }: DraftSnapshot,
    scope: "one" | "following",
  ) {
    const baseline = originalBaseline ?? draft;
    const scheduleUnchanged = !!task && sameDraftSchedule(draft, baseline);
    const input = taskPayload(draft, zone, {
      unchangedSchedule: scheduleUnchanged,
      editing: !!task,
      previousTask: task,
      recurrenceScope: scope,
    });
    const { scheduledDate, scheduledEndDate, startTime, endTime, ...content } =
      input;
    // Following edits are patches: unchanged form values must not overwrite
    // individually customized sibling occurrences.
    const original =
      task && scope === "following"
        ? taskPayload(baseline, zone, {
            unchangedSchedule: true,
            editing: true,
            previousTask: task,
          })
        : null;
    const patch = original
      ? Object.fromEntries(
          Object.entries(input).filter(
            ([key, value]) =>
              value !== original[key as keyof typeof original] ||
              (key === "scheduledEndDate" &&
                !!scheduledEndDate &&
                scheduledDate !== original.scheduledDate),
          ),
        )
      : scheduleUnchanged
        ? content
        : {
            ...content,
            scheduledDate,
            scheduledEndDate,
            startTime,
            endTime,
          };
    if (task && draft.deadline === baseline.deadline) delete patch.deadline;
    const repeating = !task && draft.cadence && draft.cadence !== "none";
    return {
      path: task ? `/tasks/${task.id}` : repeating ? "/series" : "/tasks",
      method: task ? "PATCH" : "POST",
      body: task
        ? {
            ...patch,
            expectedRevision: baseRevision,
            ...(task.seriesId
              ? {
                  scope,
                  ...(scope === "following"
                    ? {
                        expectedSeriesRevision: seriesRevision,
                        ...(draft.cadence
                          ? {
                              recurrence: {
                                cadence: draft.cadence,
                                intervalDays:
                                  draft.cadence === "weekly"
                                    ? 7
                                    : draft.cadence === "daily"
                                      ? 1
                                      : draft.intervalDays ||
                                        seriesRule?.intervalDays ||
                                        2,
                                endDate:
                                  draft.endDate === undefined
                                    ? (seriesRule?.endDate ?? null)
                                    : draft.endDate || null,
                              },
                            }
                          : {}),
                      }
                    : {}),
                }
              : {}),
          }
        : repeating
          ? {
              task: input,
              cadence: draft.cadence,
              intervalDays:
                draft.cadence === "interval"
                  ? draft.intervalDays
                  : draft.cadence === "weekly"
                    ? 7
                    : 1,
              endDate: draft.endDate || null,
            }
          : input,
    };
  }
  const command = useDurableMutation({
    owner,
    operation: `task-save:${task?.id ?? "new"}`,
    slot,
    execute,
    backgroundInvalidation: false,
    validate: (path, method, body): body is object => {
      if (!body || typeof body !== "object" || Array.isArray(body))
        return false;
      if (task)
        return (
          path === `/tasks/${task.id}` &&
          method === "PATCH" &&
          "expectedRevision" in body &&
          Number.isInteger(body.expectedRevision)
        );
      if (method !== "POST") return false;
      if (path === "/tasks")
        return "title" in body && typeof body.title === "string";
      return (
        path === "/series" &&
        "task" in body &&
        !!body.task &&
        typeof body.task === "object" &&
        "title" in body.task &&
        typeof body.task.title === "string" &&
        "cadence" in body &&
        typeof body.cadence === "string"
      );
    },
    publish: (_result, submitted) =>
      finishSubmittedDraft(slot.key, (snapshot) => {
        // Older drafts have no submission marker. Rebuild the request from the
        // stored form before clearing it, even when recovery was explicitly retried.
        try {
          const scope =
            "scope" in submitted.body && submitted.body.scope === "following"
              ? "following"
              : "one";
          // Legacy records lack a submission fingerprint and timezone. Compare
          // their local deadline with the recovered form, and retain the exact
          // deadline already serialized in the request.
          const body =
            submitted.path === "/series"
              ? (submitted.body as { task: object }).task
              : submitted.body;
          if (snapshot.draft.deadline !== recoveryDraft.current.deadline)
            return false;
          const draft = { ...snapshot.draft };
          delete draft.deadline;
          const rebuilt = buildRequest(
            {
              ...snapshot,
              draft,
            },
            scope,
          );
          const rebuiltBody =
            submitted.path === "/series"
              ? (rebuilt.body as { task: object }).task
              : rebuilt.body;
          if ("deadline" in body)
            Object.assign(rebuiltBody, { deadline: body.deadline });
          return (
            hashKey([rebuilt]) ===
            hashKey([
              {
                path: submitted.path,
                method: submitted.method,
                body: submitted.body,
              },
            ])
          );
        } catch {
          return false;
        }
      }),
  });
  // A reopened editor can attach to a command already running in the same
  // QueryClient. Its original observer unmounted, so only this editor can close.
  const inherited = useRef(
    command.busy ? command.record?.command.key : undefined,
  );
  useEffect(() => {
    if (!inherited.current || command.lastConfirmedKey !== inherited.current)
      return;
    inherited.current = undefined;
    if (sessionStore.getItem(slot.key) === null)
      onSaved(task ? undefined : draft);
  }, [inherited, command.lastConfirmedKey, slot.key, onSaved, task, draft]);
  const pending = command.record?.status === "unresolved";
  const serverField = useMemo(
    () => serverFieldError(command.cause),
    [command.cause],
  );
  const fieldError = localField ?? serverField;
  function setError(message: string) {
    setLocalError(message);
    if (command.record?.status === "rejected") command.dismiss();
  }
  const save = async (scope: "one" | "following" = "one") => {
    inherited.current = undefined;
    setScopePrompt(false);
    setLocalError("");
    setFieldError(null);
    const saved = () => {
      if (sessionStore.getItem(slot.key) === null)
        onSaved(task ? undefined : draft);
    };
    if (pending) {
      recoveryDraft.current = draft;
      return command.retry(saved);
    }
    try {
      const request = buildRequest(
        { draft, baseline, baseRevision, seriesRevision },
        scope,
      );
      await command.run(request.path, request.method, request.body, saved);
    } catch (error) {
      if (error instanceof FieldError) setFieldError(error);
      else setLocalError(errorMessage(error));
    }
  };
  return {
    save,
    busy: command.busy,
    pending,
    unreadable: command.blocked,
    retrying: command.retrying || command.uncertain,
    error: localError || (fieldError ? "" : command.error),
    setError,
    conflict: command.conflict || command.blocked,
    fieldError,
    setFieldError,
  };
}
