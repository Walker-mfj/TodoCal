"use client";
import { sessionStore } from "../utils/sessionStorage";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { ApiError, errorMessage, type RequestOptions } from "../api/apiClient";
import type { Execute } from "../api/apiClient";

type Command = {
  path: string;
  options: RequestOptions;
};
type Outcome =
  | { ok: true; response: unknown }
  | { ok: false; error: unknown; ambiguous: boolean };
type Running = {
  command: Command;
  serialized: string;
  result: Promise<Outcome>;
};

// In-memory requests outlive an editor. Only unresolved command bytes are
// persisted; after a full page reload their outcome is genuinely uncertain.
const inFlight = new Map<string, Running>();

function runningFor(key: string) {
  const running = inFlight.get(key);
  return running && sessionStore.getItem(key) === running.serialized
    ? running
    : undefined;
}

function start(execute: Execute, command: Command, storageKey?: string) {
  const serialized = JSON.stringify(command);
  if (storageKey) sessionStore.setItem(storageKey, serialized);
  const request = async (): Promise<Outcome> => {
    try {
      const response = await execute(command.path, command.options);
      return { ok: true, response };
    } catch (error) {
      return {
        ok: false,
        error,
        ambiguous:
          !(error instanceof ApiError) ||
          error.status >= 500 ||
          error.status === 401,
      };
    }
  };
  const running: Running = {
    command,
    serialized,
    result: request().then((outcome) => {
      if (storageKey) {
        if (inFlight.get(storageKey) === running) inFlight.delete(storageKey);
        if (
          (outcome.ok || !outcome.ambiguous) &&
          sessionStore.getItem(storageKey) === serialized
        )
          sessionStore.removeItem(storageKey);
      }
      return outcome;
    }),
  };
  if (storageKey) inFlight.set(storageKey, running);
  return running;
}

export function useCommand<T = unknown>(
  execute: Execute,
  storageKey?: string,
  onResumedSuccess?: (response: T) => void,
) {
  const pending = useRef<Command | null>(null);
  const pendingSuccess = useRef<((response: T) => void) | undefined>(undefined);
  const observation = useRef<{ running: Running } | null>(null);
  const mounted = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uncertain, setUncertain] = useState(false),
    [conflict, setConflict] = useState(false);

  const applyOutcome = useCallback(
    (outcome: Outcome, onSuccess?: (response: T) => void) => {
      if (outcome.ok || !outcome.ambiguous) {
        pending.current = null;
        pendingSuccess.current = undefined;
      }
      try {
        if (outcome.ok) {
          setUncertain(false);
          onSuccess?.(outcome.response as T);
        } else {
          setError(errorMessage(outcome.error));
          setUncertain(outcome.ambiguous);
          setConflict(
            outcome.error instanceof ApiError && outcome.error.status === 409,
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [],
  );
  const resumedSuccess = useEffectEvent((response: T) => {
    onResumedSuccess?.(response);
  });

  useEffect(() => {
    mounted.current = true;
    pending.current = null;
    pendingSuccess.current = undefined;
    setBusy(false);
    setError("");
    setUncertain(false);
    setConflict(false);
    if (storageKey) {
      const running = runningFor(storageKey);
      if (running) {
        const subscription = { running };
        observation.current = subscription;
        pending.current = running.command;
        setBusy(true);
        void running.result.then((outcome) => {
          if (observation.current !== subscription) return;
          observation.current = null;
          applyOutcome(outcome, (response) => resumedSuccess(response));
        });
      } else {
        try {
          const saved = sessionStore.getItem(storageKey);
          if (saved) {
            pending.current = JSON.parse(saved);
            setUncertain(true);
          }
        } catch {}
      }
    }
    return () => {
      mounted.current = false;
      observation.current = null;
    };
  }, [storageKey, applyOutcome]);

  async function run(
    path: string,
    method: string,
    body: unknown,
    onSuccess?: (response: T) => void,
  ) {
    if (observation.current || (storageKey && runningFor(storageKey))) return;
    setBusy(true);
    setError("");
    setConflict(false);
    setUncertain(false);
    const command = pending.current || {
      path,
      options: { method, body, key: crypto.randomUUID() },
    };
    const success = pendingSuccess.current || onSuccess;
    pending.current = command;
    pendingSuccess.current = success;
    const running = start(execute, command, storageKey);
    const subscription = { running };
    observation.current = subscription;
    const outcome = await running.result;
    if (!mounted.current || observation.current !== subscription) return;
    observation.current = null;
    applyOutcome(outcome, success);
  }
  function dismissError() {
    setError("");
    setConflict(false);
  }
  return { run, busy, error, uncertain, conflict, dismissError };
}
