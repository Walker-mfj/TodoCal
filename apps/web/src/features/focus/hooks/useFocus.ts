"use client";
import { handleBackgroundTask } from "../../../shared/utils/handleBackgroundTask";
import { playTimerSound } from "../utils/timerSound";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useOwnedQuery } from "../../auth";
import { useSession } from "../../auth";
import { useDurableMutation } from "../../../shared/hooks/useDurableMutation";
import { isTimerCommand } from "../utils/timerCommand";
import type { components } from "../../../shared/api/apiTypes.generated";
export type FocusState = components["schemas"]["FocusState"];
export type FocusKind = components["schemas"]["FocusSession"]["kind"];
export function useFocus() {
  const { session, execute, connected } = useSession();
  const query = useOwnedQuery<FocusState>("focus", "/focus");
  const client = useQueryClient();
  const owner = session!.user.id;
  const command = useDurableMutation({
    execute,
    owner,
    operation: "timer",
    validate: isTimerCommand,
    // The next action takes its session ID and revision from the refreshed GET.
    backgroundInvalidation: false,
  });
  const audio = useRef<AudioContext | null>(null);
  const previous = useRef<string | null>(null);
  const checked = useRef("");
  const [permission, setPermission] = useState<string>(
    typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission,
  );
  useEffect(
    () => () => {
      handleBackgroundTask(audio.current?.close());
    },
    [],
  );
  const { data: state, dataUpdatedAt, refetch } = query;
  const active = state?.active;
  // Anchor each server snapshot once in the shared controller. Newly mounted
  // displays must not restart the countdown from the old elapsedSeconds.
  const received = useRef({
    version: dataUpdatedAt,
    at: performance.now(),
  });
  if (received.current.version !== dataUpdatedAt) {
    received.current = {
      version: dataUpdatedAt,
      at: performance.now(),
    };
  }
  const receivedAt = received.current.at;
  // No tick at this level anymore: schedule a single refetch for the moment
  // the running session expires, so the server can confirm completion.
  useEffect(() => {
    if (active?.status !== "running" || !connected) return;
    const key = `${active.id}:${active.revision}:${dataUpdatedAt}`;
    if (checked.current === key) return;
    const ms = Math.max(
      0,
      (active.targetSeconds - active.elapsedSeconds) * 1000 -
        (performance.now() - receivedAt),
    );
    const id = setTimeout(() => {
      checked.current = key;
      handleBackgroundTask(refetch());
    }, ms + 300);
    return () => clearTimeout(id);
  }, [active, connected, dataUpdatedAt, receivedAt, refetch]);
  useEffect(() => {
    if (
      previous.current &&
      state?.last?.id === previous.current &&
      state.last.status === "completed"
    ) {
      // GET /focus settles the session server-side; refresh derived views
      // without refetching the already up-to-date focus query.
      handleBackgroundTask(
        client.invalidateQueries({
          predicate: (entry) =>
            entry.queryKey[0] === session!.user.id &&
            entry.queryKey[1] !== "focus",
        }),
      );
      if (session!.settings.sound && audio.current?.state === "running") {
        try {
          playTimerSound(
            audio.current,
            session!.settings.timerSound,
            session!.settings.soundVolume ?? 75,
          );
        } catch {}
      }
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification("Session complete", {
            body: "Your time is saved. Start the next session whenever you are ready.",
          });
        } catch {}
      }
    }
    previous.current = state?.active?.id || null;
  }, [state, session, client]);
  const primeSound = () => {
    if (!session!.settings.sound) return;
    try {
      audio.current ??= new AudioContext();
      audio.current.resume().catch(() => {});
    } catch {}
  };
  const blocked =
    !connected ||
    query.isPending ||
    !!query.error ||
    command.busy ||
    command.uncertain ||
    command.conflict ||
    command.blocked;
  const start = (
    kind: FocusKind,
    taskId?: string,
    durationMinutes?: number,
  ) => {
    if (blocked || active) return;
    primeSound();
    return command.run("/focus", "POST", {
      kind,
      ...(durationMinutes === undefined ? {} : { durationMinutes }),
      taskId: kind === "focus" ? taskId || null : null,
    });
  };
  const change = (action: "pause" | "resume" | "end") => {
    if (blocked || !active) return;
    if (action === "resume") primeSound();
    return command.run(`/focus/${active.id}/${action}`, "POST", {
      expectedRevision: active.revision,
    });
  };
  return {
    query,
    state,
    active,
    receivedAt,
    command,
    connected,
    permission,
    start,
    change,
    blocked,
    retry: async () => {
      if (connected && !query.isPending) await command.retry();
    },
    enableNotifications: async () => {
      try {
        setPermission(await Notification.requestPermission());
      } catch {
        setPermission("denied");
      }
    },
  };
}
export type FocusController = ReturnType<typeof useFocus>;
