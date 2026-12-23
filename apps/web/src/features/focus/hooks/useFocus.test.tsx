import { requiredAt } from "../../../../../../tests/web/requiredAt";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { SessionProvider, useSession } from "../../auth";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import { useFocus } from "./useFocus";

const owner = "focus-owner";
const storage = `focus:command:${owner}:timer`;
const id = "00000000-0000-0000-0000-000000000001";
const idle = { active: null, last: null, nextKind: "focus" };
const paused = {
  ...idle,
  active: { id, kind: "focus", status: "paused", revision: 2 },
};
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "X-Account-ID": owner } });

async function mount(
  serve: (path: string, init?: RequestInit) => Promise<Response>,
) {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return url.endsWith("/auth/me")
      ? reply({
          user: { id: owner },
          settings: { sound: false },
          csrfToken: "csrf",
        })
      : serve(url.replace("/api/v1", ""), init);
  });
  function SignedIn({ children }: { children: ReactNode }) {
    return useSession().session ? children : null;
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = renderHook(useFocus, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <SessionProvider>
          <SignedIn>{children}</SignedIn>
        </SessionProvider>
      </QueryClientProvider>
    ),
  });
  await waitFor(() => expect(view.result.current?.query.isFetched).toBe(true));
  return view.result;
}

it("keeps a replay pending through the authoritative focus read and preserves its legacy request bytes", async () => {
  const path = `/focus/${id}/pause`;
  const options = {
    method: "POST",
    body: { expectedRevision: 1 },
    key: "installed-timer-retry-key",
  };
  sessionStore.setItem(storage, JSON.stringify({ path, options }));
  const writes = vi.fn();
  let finishRead!: (response: Response) => void;
  const view = await mount(async (requestPath, init) => {
    if (init?.method === "POST") {
      writes(
        requestPath,
        init.body,
        new Headers(init.headers).get("Idempotency-Key"),
      );
      return reply(idle);
    }
    if (writes.mock.calls.length)
      return new Promise((resolve) => {
        finishRead = resolve;
      });
    return reply(idle);
  });
  expect(view.current.command.uncertain).toBe(true);
  await act(() => view.current.start("focus"));
  expect(writes).not.toHaveBeenCalled();
  let saving!: Promise<void>;
  act(() => {
    saving = view.current.retry();
  });
  await waitFor(() => expect(finishRead).toBeTypeOf("function"));
  expect(view.current.blocked).toBe(true);
  expect(view.current.command.busy).toBe(true);
  await act(() => view.current.start("short_break"));
  expect(writes).toHaveBeenCalledExactlyOnceWith(
    path,
    JSON.stringify(options.body),
    options.key,
  );
  await act(async () => {
    finishRead(reply(paused));
    await saving;
  });
  await waitFor(() => expect(view.current.active?.revision).toBe(2));
  expect(view.current.blocked).toBe(false);
  expect(sessionStore.getItem(storage)).toBeNull();
});

it("supersedes a cold Focus read started before a replay committed", async () => {
  sessionStore.setItem(
    storage,
    JSON.stringify({
      path: `/focus/${id}/pause`,
      options: {
        method: "POST",
        body: { expectedRevision: 1 },
        key: "installed-timer-retry-key",
      },
    }),
  );
  const commit = Promise.withResolvers<Response>();
  const stale = Promise.withResolvers<Response>();
  const fresh = Promise.withResolvers<Response>();
  const read = vi
    .fn()
    .mockResolvedValueOnce(reply({}, 500))
    .mockReturnValueOnce(stale.promise)
    .mockReturnValueOnce(fresh.promise);
  const write = vi.fn(() => commit.promise);
  const view = await mount(async (_path, init) =>
    init?.method === "POST" ? write() : read(init?.signal),
  );
  expect(view.current.query.isError).toBe(true);
  let retry!: Promise<void>;
  act(() => {
    retry = view.current.retry();
  });
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  let refetch!: Promise<unknown>;
  act(() => {
    refetch = view.current.query.refetch();
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await act(async () => {
    commit.resolve(reply({}));
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  expect(requiredAt(read.mock.calls, 1)[0].aborted).toBe(true);
  await act(async () => {
    stale.resolve(reply(idle));
    await refetch;
  });
  expect(view.current.blocked).toBe(true);
  expect(view.current.query.data).toBeUndefined();
  await act(async () => {
    fresh.resolve(reply(paused));
    await retry;
  });
  await waitFor(() => expect(view.current.blocked).toBe(false));
  expect(view.current.active).toMatchObject({ id, revision: 2 });
});

it.each([
  { path: "/auth/logout", body: {} },
  { path: "/focus", body: { kind: "focus", durationMinutes: 181 } },
  { path: "/focus", body: { kind: "short_break", taskId: id } },
  { path: "/focus", body: { kind: "focus", unknown: true } },
  { path: `/focus/${id}/resume`, body: { expectedRevision: 0 } },
  { path: "/focus/invalid/pause", body: { expectedRevision: 1 } },
])(
  "blocks malformed saved timer requests until discarded ($path, $body)",
  async ({ path, body }) => {
    sessionStore.setItem(
      storage,
      JSON.stringify({
        path,
        options: { method: "POST", body, key: "malformed-timer-key" },
      }),
    );
    const writes = vi.fn();
    const view = await mount(async (_path, init) => {
      if (init?.method === "POST") writes();
      return reply(idle);
    });
    expect(view.current.blocked).toBe(true);
    await act(() => view.current.retry());
    await act(() => view.current.start("focus"));
    expect(writes).not.toHaveBeenCalled();
    act(() => view.current.command.dismiss());
    expect(view.current.blocked).toBe(false);
    await act(() => view.current.start("long_break", undefined, 15));
    expect(writes).toHaveBeenCalledTimes(1);
  },
);

it("lets the user dismiss a revision conflict and issue a new action at the refreshed revision", async () => {
  const writes = vi.fn();
  const view = await mount(async (path, init) => {
    if (init?.method !== "POST")
      return reply({
        ...paused,
        active: {
          ...paused.active,
          revision: writes.mock.calls.length ? 3 : 2,
        },
      });
    writes(path, init.body, new Headers(init.headers).get("Idempotency-Key"));
    return writes.mock.calls.length === 1
      ? reply(
          { error: { code: "revision_conflict", message: "Timer changed" } },
          409,
        )
      : reply(idle);
  });
  await act(() => view.current.change("resume"));
  expect(view.current.command.conflict).toBe(true);
  expect(view.current.blocked).toBe(true);
  await act(() => view.current.retry());
  expect(writes).toHaveBeenCalledTimes(1);
  act(() => view.current.command.dismiss());
  await act(() => view.current.change("end"));
  expect(writes.mock.calls.map(([path]) => path)).toEqual([
    `/focus/${id}/resume`,
    `/focus/${id}/end`,
  ]);
  expect(writes.mock.calls.map(([, body]) => JSON.parse(body))).toEqual([
    { expectedRevision: 2 },
    { expectedRevision: 3 },
  ]);
  expect(requiredAt(writes.mock.calls, 1)[2]).not.toBe(
    requiredAt(writes.mock.calls, 0)[2],
  );
});
