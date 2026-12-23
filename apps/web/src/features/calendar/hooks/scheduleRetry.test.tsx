import { requiredAt } from "../../../../../../tests/web/requiredAt";
import { it, expect, vi, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { QueryProvider } from "../../../shared/components/QueryProvider";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import { useSchedule } from "./useSchedule";
import type { Task } from "../../../shared/api/domainTypes";
const mocks = vi.hoisted(() => ({ execute: vi.fn(), read: vi.fn() }));
vi.mock("../../auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../auth")>()),
  useSession: () => ({
    session: { user: { id: "A" } },
    connected: true,
    execute: mocks.execute,
    read: mocks.read,
  }),
}));
afterEach(() => vi.useRealTimers());
it("does not subtract response latency twice from Undo", async () => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  vi.setSystemTime(new Date("2030-10-19T12:00:00Z"));
  mocks.execute.mockImplementation(async (_path, options) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    options.onResponse(
      new Response("{}", { headers: { Date: new Date().toUTCString() } }),
    );
    return {
      task: {},
      undo: { id: "undo", expiresAt: "2030-10-19T12:00:10Z" },
      serverNow: "2030-10-19T12:00:00Z",
    };
  });
  const { result } = renderHook(() => useSchedule(), {
    wrapper: QueryProvider,
  });
  act(() =>
    result.current.schedule(
      { id: "task", revision: 1, title: "Read" } as Task,
      { scheduledDate: "2030-10-19", startTime: "09:00", endTime: "09:30" },
    ),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  expect(result.current.toast).not.toBeNull();
  expect(result.current.toast!.deadline - performance.now()).toBe(5000);
});

it("dispatches and retries scheduling when storage writes and deletion fail", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  mocks.execute
    .mockReset()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValue({});
  const first = renderHook(() => useSchedule(), { wrapper: QueryProvider });
  await act(async () =>
    first.result.current.schedule(
      { id: "retry-task", revision: 1, title: "Read" } as Task,
      { scheduledDate: "2030-10-19", startTime: null, endTime: null },
    ),
  );
  expect(first.result.current.busy).toBe(false);
  const call = requiredAt(mocks.execute.mock.calls, 0);
  first.unmount();
  const second = renderHook(() => useSchedule(), { wrapper: QueryProvider });
  await act(async () => second.result.current.retry());
  expect(requiredAt(mocks.execute.mock.calls, 1)[0]).toBe(call[0]);
  expect(requiredAt(mocks.execute.mock.calls, 1)[1].key).toBe(call[1].key);
  expect(requiredAt(mocks.execute.mock.calls, 1)[1].body).toEqual(call[1].body);
  expect(second.result.current.busy).toBe(false);
  expect(second.result.current.blocked).toBe(false);
});

it("asks before scheduling a repeating task and cancels without saving", async () => {
  mocks.execute.mockReset();
  const { result } = renderHook(() => useSchedule(), {
    wrapper: QueryProvider,
  });
  act(() =>
    result.current.schedule(
      { id: "repeat", seriesId: "series", revision: 1, title: "Read" } as Task,
      { scheduledDate: "2030-10-20", startTime: "10:00", endTime: "10:30" },
    ),
  );
  expect(mocks.execute).not.toHaveBeenCalled();
  expect(result.current.choice?.task.id).toBe("repeat");
  act(() => result.current.cancelChoice());
  expect(result.current.choice).toBeNull();
  expect(mocks.execute).not.toHaveBeenCalled();
});
it("keeps the existing single-occurrence schedule and Undo path", async () => {
  mocks.execute.mockReset().mockResolvedValue({});
  const { result } = renderHook(() => useSchedule(), {
    wrapper: QueryProvider,
  });
  act(() =>
    result.current.schedule(
      { id: "repeat", seriesId: "series", revision: 2, title: "Read" } as Task,
      { scheduledDate: "2030-10-20", startTime: "10:00", endTime: "10:30" },
    ),
  );
  await act(async () => result.current.chooseScope("one"));
  expect(requiredAt(mocks.execute.mock.calls, 0)[0]).toBe(
    "/tasks/repeat/schedule",
  );
  expect(requiredAt(mocks.execute.mock.calls, 0)[1].body.expectedRevision).toBe(
    2,
  );
});

it("sends only schedule fields for following occurrences and retains scope on retry", async () => {
  mocks.read.mockResolvedValue({ revision: 4 });
  mocks.execute
    .mockReset()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValue({});
  const { result } = renderHook(() => useSchedule(), {
    wrapper: QueryProvider,
  });
  const schedule = {
    scheduledDate: "2030-10-20",
    startTime: "10:00",
    endTime: "10:30",
  };
  act(() =>
    result.current.schedule(
      {
        id: "repeat",
        seriesId: "series",
        revision: 2,
        title: "Read",
        scheduledDate: "2030-10-19",
      } as Task,
      schedule,
    ),
  );
  await act(async () => result.current.chooseScope("following"));
  expect(requiredAt(mocks.execute.mock.calls, 0)[0]).toBe("/tasks/repeat");
  expect(requiredAt(mocks.execute.mock.calls, 0)[1].body).toEqual({
    ...schedule,
    scope: "following",
    expectedRevision: 2,
    expectedSeriesRevision: 4,
  });
  const first = requiredAt(mocks.execute.mock.calls, 0)[1];
  await act(async () => result.current.retry());
  expect(requiredAt(mocks.execute.mock.calls, 1)[1].key).toBe(first.key);
  expect(requiredAt(mocks.execute.mock.calls, 1)[1].body).toEqual(first.body);
});

it.each([false, true])(
  "settles only the matching schedule after unmount (replacement %s)",
  async (replace) => {
    let finish!: (value: unknown) => void;
    mocks.execute.mockReset().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const editor = renderHook(() => useSchedule(), { wrapper: QueryProvider });
    act(() =>
      editor.result.current.schedule(
        { id: "calendar-task", revision: 1, title: "Original" } as Task,
        { scheduledDate: "2030-10-19", startTime: null, endTime: null },
      ),
    );
    await waitFor(() => expect(mocks.execute).toHaveBeenCalledTimes(1));
    editor.unmount();
    const storage = "focus:command:A:schedule";
    if (replace) sessionStore.setItem(storage, "replacement");
    await act(async () => finish({}));
    expect(sessionStore.getItem(storage)).toBe(replace ? "replacement" : null);
  },
);

it("recovers an old schedule only on explicit retry and keeps the task label for Undo", async () => {
  const options = {
    method: "POST",
    key: "legacy-calendar-request",
    body: {
      scheduledDate: "2030-10-19",
      startTime: null,
      endTime: null,
      expectedRevision: 2,
    },
  };
  sessionStore.setItem(
    "focus:command:A:schedule",
    JSON.stringify({
      path: "/tasks/old/schedule",
      options,
      kind: "schedule",
      label: "Old task",
    }),
  );
  mocks.execute.mockReset().mockResolvedValue({
    undo: {
      id: "undo",
      expiresAt: new Date(Date.now() + 5000).toISOString(),
    },
  });
  const editor = renderHook(() => useSchedule(), { wrapper: QueryProvider });
  expect(mocks.execute).not.toHaveBeenCalled();
  await act(async () => editor.result.current.retry());
  expect(mocks.execute).toHaveBeenCalledWith(
    "/tasks/old/schedule",
    expect.objectContaining(options),
  );
  expect(editor.result.current.toast?.label).toBe("Old task");
});

it("does not offer an expired Undo on replay when the workstation clock lags the server", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-10-19T12:00:00Z"));
  mocks.execute
    .mockReset()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockImplementation(async (_path, options) => {
      options.onResponse(
        new Response("{}", {
          headers: { Date: "Sat, 19 Oct 2030 12:10:10 GMT" },
        }),
      );
      return { undo: { id: "expired", expiresAt: "2030-10-19T12:10:10Z" } };
    });
  const editor = renderHook(() => useSchedule(), { wrapper: QueryProvider });
  await act(async () =>
    editor.result.current.schedule(
      { id: "expiry", title: "Read", revision: 1 } as Task,
      { scheduledDate: "2030-10-19", startTime: null, endTime: null },
    ),
  );
  await act(async () => editor.result.current.retry());
  expect(editor.result.current.toast).toBeNull();
  act(() => editor.result.current.undo());
  expect(mocks.execute).toHaveBeenCalledTimes(2);
});
