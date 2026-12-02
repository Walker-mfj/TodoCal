import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError, type Execute } from "../api/apiClient";
import { sessionStore } from "../utils/sessionStorage";
import { useCommand } from "./useCommand";

function startCommand(key: string) {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const execute = vi.fn(() => promise) as unknown as Execute;
  const onSuccess = vi.fn();
  const view = renderHook(() => useCommand(execute, key));
  let operation!: Promise<void>;
  act(() => {
    operation = view.result.current.run("/groups/g", "DELETE", {}, onSuccess);
  });
  expect(sessionStore.getItem(key)).not.toBeNull();
  view.unmount();
  return { execute, onSuccess, operation, resolve, reject };
}

it("clears a confirmed command after unmount", async () => {
  const key = "focus:command:confirmed:groups";
  const request = startCommand(key);
  request.resolve();
  await request.operation;
  expect(sessionStore.getItem(key)).toBeNull();
  expect(request.onSuccess).not.toHaveBeenCalled();
  const view = renderHook(() => useCommand(request.execute, key));
  expect(view.result.current.uncertain).toBe(false);
});

it("clears a definitively rejected command after unmount", async () => {
  const key = "focus:command:rejected:groups";
  const request = startCommand(key);
  request.reject(new ApiError(409, "Conflict"));
  await request.operation;
  expect(sessionStore.getItem(key)).toBeNull();
});

it("retains an uncertain command after unmount", async () => {
  const key = "focus:command:uncertain:groups";
  const request = startCommand(key);
  const stored = sessionStore.getItem(key);
  request.reject(new TypeError("Offline"));
  await request.operation;
  expect(sessionStore.getItem(key)).toBe(stored);
  const view = renderHook(() => useCommand(request.execute, key));
  expect(view.result.current.uncertain).toBe(true);
});

it("does not clear a newer persisted command", async () => {
  const key = "focus:command:replacement:groups";
  const request = startCommand(key);
  const replacement = JSON.stringify({
    path: "/groups",
    options: { method: "POST", key: crypto.randomUUID(), body: {} },
  });
  sessionStore.setItem(key, replacement);
  request.resolve();
  await request.operation;
  expect(sessionStore.getItem(key)).toBe(replacement);
});
