"use client";
import { sessionStore } from "../utils/sessionStorage";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage, type RequestOptions } from "../api/apiClient";
import type { Execute } from "../api/apiClient";
type Command<T> = {
  path: string;
  options: RequestOptions;
  onSuccess?: (response: T) => void;
};
// Persist uncertain commands separately from form values; retries reuse exact bytes/key.
export function useCommand<T = unknown>(execute: Execute, storageKey?: string) {
  const pending = useRef<Command<T> | null>(null),
    mounted = useRef(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uncertain, setUncertain] = useState(false),
    [conflict, setConflict] = useState(false);
  useEffect(() => {
    mounted.current = true;
    if (storageKey) {
      try {
        const saved = sessionStore.getItem(storageKey);
        if (saved) {
          pending.current = JSON.parse(saved);
          setUncertain(true);
        }
      } catch {}
    }
    return () => {
      mounted.current = false;
    };
  }, [storageKey]);
  async function run(
    path: string,
    method: string,
    body: unknown,
    onSuccess?: (response: T) => void,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setConflict(false);
    const command = pending.current || {
      path,
      options: { method, body, key: crypto.randomUUID() },
      onSuccess,
    };
    pending.current = command;
    const serialized = JSON.stringify({
      path: command.path,
      options: command.options,
    });
    if (storageKey) sessionStore.setItem(storageKey, serialized);
    const clearPending = () => {
      if (pending.current === command) pending.current = null;
      // Settlement owns the persisted command even after navigation unmounts
      // the form. Never remove a different command saved in the meantime.
      if (storageKey && sessionStore.getItem(storageKey) === serialized)
        sessionStore.removeItem(storageKey);
    };
    try {
      const response = await execute<T>(command.path, command.options);
      clearPending();
      if (!mounted.current) return;
      setUncertain(false);
      (command.onSuccess || onSuccess)?.(response);
    } catch (e) {
      const ambiguous =
        !(e instanceof ApiError) || e.status >= 500 || e.status === 401;
      if (!ambiguous) clearPending();
      if (!mounted.current) return;
      setError(errorMessage(e));
      setUncertain(ambiguous);
      setConflict(e instanceof ApiError && e.status === 409);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function dismissError() {
    setError("");
    setConflict(false);
  }
  return { run, busy, error, uncertain, conflict, dismissError };
}
