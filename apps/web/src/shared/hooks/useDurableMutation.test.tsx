import { requiredAt } from "../../../../../tests/web/requiredAt";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ApiError, type Execute } from "../api/apiClient";
import { sessionStore } from "../utils/sessionStorage";
import { useDurableMutation } from "./useDurableMutation";

type Body = { name: string };
const owner = "test-owner";
const storage = `focus:command:${owner}:groups`;
const validate = (path: string, method: string, body: unknown): body is Body =>
  path === "/groups" &&
  method === "POST" &&
  !!body &&
  typeof body === "object" &&
  "name" in body &&
  typeof body.name === "string";
function mount(
  execute: Execute,
  client = new QueryClient(),
  publish = vi.fn(),
) {
  return renderHook(
    () =>
      useDurableMutation({
        owner,
        operation: "groups",
        validate,
        execute,
        publish,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
}
function deferred() {
  let settle!: (data: unknown) => void;
  const promise = new Promise<unknown>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}
it("admits once across observers, publishes after unmount, and suppresses the absent initiator's feedback", async () => {
  const reply = deferred(),
    client = new QueryClient();
  const execute = vi.fn().mockReturnValue(reply.promise),
    publish = vi.fn(),
    toast = vi.fn();
  const first = mount(execute, client, publish),
    second = mount(execute, client, publish);
  const body = { name: "Original" };
  let pending!: Promise<void[]>;
  act(() => {
    const original = first.result.current.run("/groups", "POST", body, toast);
    body.name = "Changed";
    pending = Promise.all([
      original,
      second.result.current.run("/groups", "POST", body),
      second.result.current.retry(),
    ]);
  });
  await waitFor(() => expect(second.result.current.busy).toBe(true));
  expect(second.result.current.uncertain).toBe(false);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(requiredAt(execute.mock.calls, 0)[1].body.name).toBe("Original");
  first.unmount();
  await act(async () => {
    reply.settle({ id: "saved" });
    await pending;
  });
  expect(publish).toHaveBeenCalledTimes(1);
  expect(toast).not.toHaveBeenCalled();
  expect(second.result.current.record).toBeNull();
});

it.each(["expiry", "logout", "replacement"])(
  "ignores late success after %s, including same-owner re-login",
  async (boundary) => {
    const reply = deferred(),
      client = new QueryClient(),
      publish = vi.fn(),
      toast = vi.fn();
    const first = mount(
      vi.fn().mockReturnValue(reply.promise),
      client,
      publish,
    );
    let pending!: Promise<void>;
    act(() => {
      pending = first.result.current.run(
        "/groups",
        "POST",
        { name: "private" },
        toast,
      );
    });
    await waitFor(() => expect(first.result.current.busy).toBe(true));
    const prior = sessionStore.getItem(storage);
    first.unmount();
    if (boundary !== "replacement") client.clear();
    if (boundary === "logout") sessionStore.clearOwner(owner);
    if (boundary === "replacement")
      sessionStore.setItem(storage, "replacement");
    const current = mount(vi.fn(), client);
    await act(async () => {
      reply.settle({});
      await pending;
    });
    expect(publish).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(sessionStore.getItem(storage)).toBe(
      boundary === "expiry"
        ? prior
        : boundary === "logout"
          ? null
          : "replacement",
    );
    if (boundary === "expiry")
      expect(current.result.current.uncertain).toBe(true);
  },
);

it.each([
  [new ApiError(409, "Changed", "revision_conflict"), "conflict"],
  [new ApiError(409, "Different payload", "idempotency_conflict"), "rejected"],
  [new ApiError(422, "Invalid", "validation"), "rejected"],
  [new ApiError(401, "Expired"), "unresolved"],
  [new ApiError(503, "Down"), "unresolved"],
  [new TypeError("Network error"), "unresolved"],
] as const)(
  "retains the submitted input after %s as %s even without runtime history",
  async (error, status) => {
    const execute = vi.fn().mockRejectedValue(error),
      source = mount(execute);
    await act(() =>
      source.result.current.run("/groups", "POST", { name: "input" }),
    );
    source.unmount();
    const fresh = mount(execute);
    expect(fresh.result.current.record).toMatchObject({
      command: { body: { name: "input" } },
      status,
    });
    expect(fresh.result.current.uncertain).toBe(status === "unresolved");
    if (status !== "unresolved") {
      await act(() => fresh.result.current.retry());
      expect(execute).toHaveBeenCalledTimes(1);
    }
  },
);

it("replays a legacy command only on explicit retry with its original path, payload and key", async () => {
  const options = {
    body: { name: "original" },
    method: "POST",
    key: "original-request-key",
  };
  sessionStore.setItem(storage, JSON.stringify({ path: "/groups", options }));
  const execute = vi.fn().mockResolvedValue({}),
    view = mount(execute);
  expect(view.result.current.uncertain).toBe(true);
  await act(() =>
    view.result.current.run("/groups", "POST", { name: "updated" }),
  );
  expect(execute).not.toHaveBeenCalled();
  await act(() => view.result.current.retry());
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    "/groups",
    expect.objectContaining({ ...options, owner }),
  );
});

it.each([
  "malformed",
  JSON.stringify({ schemaVersion: 20 }),
  JSON.stringify({
    path: "/auth/logout",
    options: { key: "key", method: "POST", body: { name: "input" } },
  }),
  JSON.stringify({
    schemaVersion: 1,
    status: "unresolved",
    command: {
      owner: "other",
      operation: "groups",
      key: "id",
      path: "/groups",
      method: "POST",
      body: { name: "private" },
    },
  }),
])(
  "blocks corrupt or foreign records until explicitly discarded",
  async (raw) => {
    sessionStore.setItem(storage, raw);
    const execute = vi.fn(),
      view = mount(execute);
    expect(view.result.current.blocked).toBe(true);
    await act(() =>
      view.result.current.run("/groups", "POST", { name: "new" }),
    );
    await act(() => view.result.current.retry());
    expect(execute).not.toHaveBeenCalled();
    act(() => view.result.current.dismiss());
    expect(view.result.current.blocked).toBe(false);
  },
);

it("refuses offline admission and preserves the exact request through quota failure and explicit retry", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Disconnected"))
    .mockResolvedValue({});
  const first = mount(execute);
  await act(() =>
    first.result.current.run("/groups", "POST", { name: "lost" }),
  );
  expect(sessionStore.getItem(storage)).toBeNull();
  online.mockReturnValue(true);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("QuotaExceededError");
  });
  await act(() =>
    first.result.current.run("/groups", "POST", { name: "exact" }),
  );
  first.unmount();
  const restored = mount(execute);
  await act(() => restored.result.current.retry());
  expect(execute).toHaveBeenCalledTimes(2);
  expect(requiredAt(execute.mock.calls, 0)).toEqual(
    requiredAt(execute.mock.calls, 1),
  );
});
