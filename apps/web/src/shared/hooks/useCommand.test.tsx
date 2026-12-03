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

it("reattaches to a running command without replaying it", async () => {
  const key = "focus:command:reattached:groups";
  const request = startCommand(key);
  const resumed = vi.fn();
  const view = renderHook(() => useCommand(request.execute, key, resumed));
  expect(view.result.current.busy).toBe(true);
  expect(view.result.current.uncertain).toBe(false);
  await act(async () => {
    await view.result.current.run("/groups/g", "DELETE", {});
    request.resolve();
    await request.operation;
  });
  expect(request.execute).toHaveBeenCalledTimes(1);
  expect(request.onSuccess).not.toHaveBeenCalled();
  expect(resumed).toHaveBeenCalledTimes(1);
  expect(view.result.current.busy).toBe(false);
  expect(view.result.current.uncertain).toBe(false);
  expect(sessionStore.getItem(key)).toBeNull();
});

it.each([
  { name: "conflict", error: new ApiError(409, "Conflict"), uncertain: false },
  { name: "offline", error: new TypeError("Offline"), uncertain: true },
])("observes $name after remount", async ({ name, error, uncertain }) => {
  const key = `focus:command:reattached-${name}:groups`;
  const request = startCommand(key);
  const stored = sessionStore.getItem(key);
  const resumed = vi.fn();
  const retry = vi.fn().mockResolvedValue(undefined);
  const view = renderHook(() => useCommand(retry, key, resumed));
  expect(view.result.current.busy).toBe(true);
  expect(view.result.current.uncertain).toBe(false);
  await act(async () => {
    request.reject(error);
    await request.operation;
  });
  expect(view.result.current.busy).toBe(false);
  expect(view.result.current.uncertain).toBe(uncertain);
  expect(view.result.current.conflict).toBe(!uncertain);
  expect(view.result.current.error).not.toBe("");
  expect(resumed).not.toHaveBeenCalled();
  expect(sessionStore.getItem(key)).toBe(uncertain ? stored : null);
  if (uncertain) {
    await act(async () => {
      await view.result.current.run("/other", "POST", {}, resumed);
    });
    expect(retry.mock.calls[0]).toEqual(
      [JSON.parse(stored!).path, JSON.parse(stored!).options],
    );
    expect(view.result.current.uncertain).toBe(false);
    expect(resumed).toHaveBeenCalledTimes(1);
  }
});
