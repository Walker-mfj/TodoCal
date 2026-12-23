"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "../../auth";
import { ownedQueryOptions } from "@digitalhome/api-client/ownedQueryOptions";
import { errorMessage } from "../../../shared/api/apiClient";
import type { Task } from "../../../shared/api/domainTypes";
import type { components } from "../../../shared/api/apiTypes.generated";
import { useDurableMutation } from "../../../shared/hooks/useDurableMutation";
import type { Schedule } from "../utils/interactions";

type ScheduleBody = Record<string, unknown>;
function validCalendarCommand(
  path: string,
  method: string,
  body: unknown,
): body is ScheduleBody {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  if (/^\/undo\/[\w-]+$/.test(path))
    return method === "POST" && !Object.keys(body).length;
  if (!("expectedRevision" in body) || !Number.isInteger(body.expectedRevision))
    return false;
  const following = method === "PATCH" && /^\/tasks\/[\w-]+$/.test(path);
  if (
    !(
      following ||
      (method === "POST" && /^\/tasks\/[\w-]+\/schedule$/.test(path))
    )
  )
    return false;
  if (
    following &&
    (!("scope" in body) ||
      body.scope !== "following" ||
      !("expectedSeriesRevision" in body) ||
      !Number.isInteger(body.expectedSeriesRevision))
  )
    return false;
  const fields = ["scheduledDate", "startTime", "endTime"];
  return (
    fields.every((field) => Object.hasOwn(body, field)) &&
    Object.entries(body).every(
      ([field, value]) =>
        field === "expectedRevision" ||
        (following && ["scope", "expectedSeriesRevision"].includes(field)) ||
        ([
          ...fields,
          "scheduledEndDate",
          "scheduledStartAt",
          "scheduledEndAt",
        ].includes(field) &&
          (value === null || typeof value === "string")),
    )
  );
}

type Toast = { label: string; id: string; deadline: number };
type Reply = components["schemas"]["ScheduledTask"] | Task;
export function useSchedule(onConfirmed?: (key: string) => void) {
  const { session, execute, read, connected } = useSession();
  const owner = session!.user.id;
  const client = useQueryClient();
  const [choice, setChoice] = useState<{ task: Task; value: Schedule } | null>(
    null,
  );
  const [choosing, setChoosing] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  useEffect(() => () => lookup.current?.abort(), [owner]);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);
  const onAdmitted = useRef<((key: string) => void) | undefined>(undefined);
  const command = useDurableMutation<ScheduleBody, Omit<Toast, "label"> | null>(
    {
      owner,
      operation: "schedule",
      validate: validCalendarCommand,
      // Show Undo on acknowledgement, preserving the absolute server deadline.
      backgroundInvalidation: true,
      admitted: (command) => {
        onAdmitted.current?.(command.key);
        onAdmitted.current = undefined;
      },
      publish: (_, command) => onConfirmed?.(command.key),
      execute: async (path, options) => {
        const timing = {
          receivedAt: performance.now(),
          responseTime: Date.now(),
        };
        const result = await execute<Reply>(path, {
          ...options,
          onResponse: (response) => {
            timing.receivedAt = performance.now();
            const date = Date.parse(response.headers.get("Date") ?? "");
            // HTTP Date has one-second precision. Use its latest possible time.
            timing.responseTime = Number.isFinite(date)
              ? date + 1000
              : Date.now();
          },
        });
        if (!("undo" in result)) return null;
        const deadline =
          timing.receivedAt +
          Math.min(
            10_000,
            Date.parse(result.undo.expiresAt) - timing.responseTime,
          );
        return { id: result.undo.id, deadline };
      },
    },
  );
  const feedback = (label: string) => (undo: Omit<Toast, "label"> | null) =>
    setToast(
      undo && undo.deadline > performance.now() ? { ...undo, label } : null,
    );
  const pending = command.record?.status === "unresolved";
  const locked = command.busy || pending || command.blocked || command.conflict;
  function scheduleOne(task: Task, value: Schedule) {
    return command.run(
      `/tasks/${task.id}/schedule`,
      "POST",
      { ...value, expectedRevision: task.revision },
      feedback(task.title),
      task.title,
    );
  }
  function schedule(
    task: Task,
    value: Schedule,
    prepare?: (key: string) => void,
  ) {
    if (locked || lookup.current || !connected || choice) return;
    onAdmitted.current = prepare;
    setToast(null);
    setError("");
    if (task.seriesId) {
      setChoice({ task, value });
      return;
    }
    scheduleOne(task, value).catch((e) => setError(errorMessage(e)));
  }
  async function chooseScope(scope: "one" | "following") {
    if (!choice || lookup.current || locked || !connected) return;
    const { task, value } = choice;
    if (scope === "one") {
      setChoice(null);
      await scheduleOne(task, value);
      return;
    }
    const controller = new AbortController();
    lookup.current = controller;
    setChoosing(true);
    setError("");
    try {
      const series = await client.fetchQuery({
        ...ownedQueryOptions<components["schemas"]["RecurrenceSeries"]>(
          [owner, "series", `/series/${task.seriesId}`],
          read,
        ),
        staleTime: 0,
      });
      if (controller.signal.aborted) return;
      setChoice(null);
      await command.run(
        `/tasks/${task.id}`,
        "PATCH",
        {
          ...value,
          scope: "following",
          expectedRevision: task.revision,
          expectedSeriesRevision: series.revision,
        },
        feedback(task.title),
        task.title,
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(errorMessage(e));
    } finally {
      if (lookup.current === controller) lookup.current = null;
      if (!controller.signal.aborted) setChoosing(false);
    }
  }
  function undo() {
    if (!toast || performance.now() >= toast.deadline || locked || !connected)
      return;
    onAdmitted.current = undefined;
    command
      .run(`/undo/${toast.id}`, "POST", {}, feedback(toast.label), toast.label)
      .catch((e) => setError(errorMessage(e)));
  }
  const rejectedUndo =
    command.record &&
    !pending &&
    command.record.command.path.startsWith("/undo/");
  return {
    schedule,
    choice,
    choosing,
    chooseScope,
    cancelChoice: () => {
      if (!choosing) {
        onAdmitted.current = undefined;
        setChoice(null);
        setError("");
      }
    },
    undo,
    retry: () =>
      command.retry(feedback(command.record?.command.label ?? "Task")),
    busy: command.busy,
    error:
      error ||
      command.error ||
      (command.conflict
        ? "This calendar change conflicts with the latest task."
        : "") ||
      (command.uncertain
        ? "A calendar change is unconfirmed. Retry to check its result."
        : ""),
    toast: rejectedUndo ? null : toast,
    pending,
    needsRecovery: pending || command.blocked || command.conflict,
    discardLabel: command.blocked
      ? "Discard unreadable calendar request"
      : command.conflict
        ? "Discard conflicting calendar change"
        : "Dismiss",
    blocked: locked || !!choice || choosing,
    reportError: (e: unknown) => setError(errorMessage(e)),
    dismiss: () => {
      if (rejectedUndo) setToast(null);
      command.dismiss();
      setError("");
    },
    expire: () => setToast(null),
  };
}
