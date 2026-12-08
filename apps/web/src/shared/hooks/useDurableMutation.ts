"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  useMutation,
  useMutationState,
  useQueryClient,
  type MutationCache,
} from "@tanstack/react-query";
import { ApiError, errorMessage, type Execute } from "../api/apiClient";
import { sessionStore } from "../utils/sessionStorage";

import {
  decodeCommand,
  storageKey,
  mutationKey,
  type DurableCommand,
  type Operation,
  type Validator,
} from "../utils/durableCommand";
export type { DurableCommand } from "../utils/durableCommand";

export type CommandAdmission =
  | "available"
  | "pending"
  | "unresolved"
  | "blocked";

function readCommandAdmission<T>(
  cache: MutationCache,
  owner: string,
  operation: Operation,
  validate: Validator<T>,
): CommandAdmission {
  if (
    cache.find({
      mutationKey: mutationKey(owner, operation),
      exact: true,
      status: "pending",
    })
  )
    return "pending";
  const raw = sessionStore.getItem(storageKey(owner, operation));
  if (raw === null) return "available";
  const record = decodeCommand(raw, owner, operation, validate);
  if (!record) return "blocked";
  return record.status === "unresolved" ? "unresolved" : "available";
}

// Render and event handlers use the same snapshot. Read it again on dispatch
// because another observer can admit a command before React renders the update.
export function useCommandAdmission<T>(
  owner: string,
  operation: Operation,
  validate: Validator<T>,
) {
  const cache = useQueryClient().getMutationCache();
  const read = useCallback(
    () => readCommandAdmission(cache, owner, operation, validate),
    [cache, owner, operation, validate],
  );
  const subscribe = useCallback(
    (notify: () => void) => {
      const offStorage = sessionStore.subscribeKey(
        storageKey(owner, operation),
        notify,
      );
      const offCache = cache.subscribe(notify);
      return () => {
        offStorage();
        offCache();
      };
    },
    [cache, owner, operation],
  );
  const state = useSyncExternalStore(
    subscribe,
    read,
    () => "available" as const,
  );
  return { state, read };
}

// Two valid uncertain legacy commands may be recovered one at a time.
export function siblingPreventsSubmit(
  state: CommandAdmission,
  replay: boolean,
) {
  return (
    state === "pending" ||
    state === "blocked" ||
    (state === "unresolved" && !replay)
  );
}

type Config<T, R> = {
  owner: string;
  execute: Execute;
  validate: Validator<T>;
  admitted?: (command: DurableCommand<T>) => void;
  publish?: (result: R, command: DurableCommand<T>) => void;
} & (
  | { operation: "groups"; readSiblingAdmission?: never }
  | {
      operation: Exclude<Operation, "groups">;
      readSiblingAdmission: () => CommandAdmission;
    }
);

type Attempt<T> = {
  command: DurableCommand<T>;
  retry: boolean;
  serialized: string;
  published: boolean;
};

export function useDurableMutation<T, R = unknown>({
  owner,
  operation,
  execute,
  validate,
  admitted,
  readSiblingAdmission,
  publish,
}: Config<T, R>) {
  const client = useQueryClient();
  const cache = client.getMutationCache();
  const key = storageKey(owner, operation);
  // A confirmation dialog or browser permission prompt may outlive its form.
  const activeKey = useRef<string | null>(null);
  useEffect(() => {
    activeKey.current = key;
    return () => {
      activeKey.current = null;
    };
  }, [key]);
  const filters = { mutationKey: mutationKey(owner, operation), exact: true };
  const raw = useSyncExternalStore(
    useCallback((notify) => sessionStore.subscribeKey(key, notify), [key]),
    () => sessionStore.getItem(key),
    () => null,
  );
  const record = useMemo(
    () => decodeCommand(raw, owner, operation, validate),
    [raw, owner, operation, validate],
  );
  const pending = useMutationState({
    filters: { ...filters, status: "pending" },
    select: (mutation) => {
      const attempt = mutation.state.variables as Attempt<T>;
      return { key: attempt.command.key, retry: attempt.retry };
    },
  });
  // SessionProvider clears the cache on every auth boundary, including re-login
  // to the same account. An old transport promise can still complete afterwards.
  const live = (attempt: Attempt<T>) =>
    !!cache.find({
      ...filters,
      predicate: (m) => m.state.variables === attempt,
    });
  const ownsRecord = (attempt: Attempt<T>) =>
    live(attempt) && sessionStore.getItem(key) === attempt.serialized;
  const mutation = useMutation({
    ...filters,
    retry: false,
    networkMode: "always",
    gcTime: 60_000,
    mutationFn: async (attempt: Attempt<T>) => {
      if (!ownsRecord(attempt))
        throw new DOMException("Command superseded", "AbortError");
      const { path, method, body, key: id } = attempt.command;
      return execute<R>(path, {
        method,
        body,
        key: id,
        owner,
        backgroundInvalidation: true,
      });
    },
    onSuccess: (result, attempt) => {
      if (!ownsRecord(attempt)) return;
      try {
        publish?.(result, attempt.command);
        attempt.published = true;
      } finally {
        if (ownsRecord(attempt)) sessionStore.removeItem(key);
      }
    },
    onError: (error, attempt) => {
      if (!ownsRecord(attempt)) return;
      const definitive =
        error instanceof ApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        error.status !== 401;
      const status = !definitive
        ? "unresolved"
        : error.status === 409 && error.code === "revision_conflict"
          ? "conflict"
          : "rejected";
      const message =
        definitive && error.status === 409 && status !== "conflict"
          ? error.message
          : errorMessage(error);
      sessionStore.setItem(
        key,
        JSON.stringify({
          schemaVersion: 1,
          command: attempt.command,
          status,
          message,
        }),
      );
    },
  });

  function dispatch(
    command: DurableCommand<T>,
    retry: boolean,
    onSuccess?: () => void,
  ) {
    const serialized = JSON.stringify({
      schemaVersion: 1,
      status: "unresolved",
      command,
    });
    // Keep immutable variables identical to the persisted wire representation.
    const attempt: Attempt<T> = {
      command: JSON.parse(serialized).command,
      retry,
      serialized,
      published: false,
    };
    sessionStore.setItem(key, serialized);
    if (!retry) admitted?.(attempt.command);
    return mutation
      .mutateAsync(attempt, {
        onSuccess: () => {
          if (
            attempt.published &&
            live(attempt) &&
            sessionStore.getItem(key) === null
          )
            onSuccess?.();
        },
      })
      .then(
        () => {},
        () => {},
      );
  }
  function canStart(replay: boolean) {
    if (
      activeKey.current !== key ||
      !navigator.onLine ||
      cache.find({ ...filters, status: "pending" })
    )
      return false;
    return !siblingPreventsSubmit(
      readSiblingAdmission?.() ?? "available",
      replay,
    );
  }
  async function run(
    path: string,
    method: string,
    body: T,
    onSuccess?: () => void,
  ) {
    if (!canStart(false) || !validate(path, method, body)) return;
    const current = sessionStore.getItem(key);
    if (current !== raw || (current !== null && record?.status !== "rejected"))
      return;
    await dispatch(
      { path, method, body, key: crypto.randomUUID(), owner, operation },
      false,
      onSuccess,
    );
  }
  async function retry(onSuccess?: () => void) {
    if (
      !canStart(true) ||
      record?.status !== "unresolved" ||
      sessionStore.getItem(key) !== raw
    )
      return;
    await dispatch(record.command, true, onSuccess);
  }
  const active =
    record?.status === "unresolved"
      ? pending.find((item) => item.key === record.command.key)
      : undefined;
  const blocked = raw !== null && !record;
  function dismiss() {
    if (
      (blocked || (record && record.status !== "unresolved")) &&
      sessionStore.getItem(key) === raw
    )
      sessionStore.removeItem(key);
  }
  return {
    record,
    readAdmission: () =>
      readCommandAdmission(cache, owner, operation, validate),
    run,
    retry,
    dismiss,
    blocked,
    busy: !!active,
    retrying: !!active?.retry,
    uncertain: record?.status === "unresolved" && !active,
    conflict: record?.status === "conflict",
    error: blocked
      ? "This saved request could not be recovered. Check the latest data before discarding it."
      : record?.message || "",
  };
}
