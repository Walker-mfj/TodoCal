import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { SessionProvider } from "../../../features/auth";
import { AppDialogProvider } from "../../../shared/components/AppDialog";
import { today } from "../../../shared/utils/dateUtils";
import HomePage from "./index";

vi.mock("../../../features/calendar", async (original) => ({
  ...(await original<typeof import("../../../features/calendar")>()),
  Calendar: ({
    onDay,
    today,
  }: {
    onDay: (date: string) => void;
    today: string;
  }) => <button onClick={() => onDay(today)}>Open calendar day</button>,
}));
vi.mock("next/image", () => ({ default: () => null }));

const date = today("UTC");
const task = {
  id: "one",
  title: "Snapshot title",
  description: "",
  priority: "medium",
  status: "incomplete",
  revision: 4,
  groupId: "group",
  scheduledDate: date,
  deadline: null,
  estimatedPomodoros: null,
  startTime: null,
  endTime: null,
  createdAt: "",
  updatedAt: "",
  seriesId: null,
  originalOccurrenceDate: null,
  hasHistoricalAttribution: false,
  hasFocusSessions: false,
};
function workspace(
  currentTask: () => Promise<unknown>,
  {
    summary = false,
    finalized = true,
    recurring = false,
    visibilityRequest,
    dayReady = Promise.resolve(),
    backlog,
  }: {
    summary?: boolean;
    finalized?: boolean;
    recurring?: boolean;
    visibilityRequest?: (path: string, request: RequestInit) => Response;
    dayReady?: Promise<void>;
    backlog?: (path: string, request: RequestInit) => Promise<unknown>;
  } = {},
) {
  const dayReads: string[] = [];
  let owner = "first";
  let seriesRevision = 5;
  let savedSettings = {
    timezone: "UTC",
    appearance: "light",
    revision: 1,
    autoHideRecurring: false,
  };
  const dayTask = recurring ? { ...task, seriesId: "recurring" } : task;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = (url instanceof Request ? url.url : String(url)).replace(
      "/api/v1",
      "",
    );
    const requestOwner = owner;
    let value: unknown;
    if (path === "/auth/me")
      value = {
        user: { id: owner, email: owner },
        settings: savedSettings,
        csrfToken: "csrf",
      };
    else if (path === "/settings" && init?.method === "PATCH") {
      if (typeof init.body !== "string")
        throw new Error("Expected JSON settings");
      const body = JSON.parse(init.body);
      expect(body.expectedRevision).toBe(savedSettings.revision);
      savedSettings = {
        ...savedSettings,
        autoHideRecurring: body.autoHideRecurring,
        revision: savedSettings.revision + 1,
      };
      value = savedSettings;
    } else if (path.startsWith("/reports/days/")) {
      dayReads.push(owner);
      await dayReady;
      value = {
        date,
        timezone: "UTC",
        focusTimezone: "UTC",
        planned: 1,
        completed: 0,
        percentage: 0,
        finalized,
        entries: [
          { task: dayTask, groupName: owner + " group", groupColor: null },
        ],
        completedTasks: 0,
        completedIds: [],
        focusSeconds: 0,
        pomodoros: 0,
        focusSessions: [],
      };
    } else if (path.startsWith("/calendar?"))
      value = {
        days: summary
          ? [
              {
                date,
                timezone: "UTC",
                planned: 5,
                completed: 2,
                percentage: 40,
                finalized: false,
                entries: [],
              },
            ]
          : [],
        overlappingHistory: [],
        tasks: [],
        warnings: [],
      };
    else if (backlog && path.startsWith("/tasks?view=unscheduled"))
      value = await backlog(path, init ?? {});
    else if (path === "/tasks/one") value = await currentTask();
    else if (path === "/series/recurring")
      value = {
        revision: seriesRevision,
        timezone: "UTC",
        task: dayTask,
        cadence: "daily",
        intervalDays: 1,
        endDate: null,
      };
    else if (path === "/tasks/one/focus")
      value = { sessions: [], actualFocusSeconds: 0 };
    else if (path === "/focus") value = { active: null, last: null };
    else if (
      visibilityRequest &&
      path.startsWith("/tasks/one/") &&
      init?.method === "POST"
    )
      return visibilityRequest(path, init);
    else if (visibilityRequest && path.startsWith("/tasks?"))
      value = {
        items: [{ ...dayTask, canHideOverdue: true }],
        nextCursor: null,
      };
    else if (path.includes("/tasks?") || path === "/groups")
      value = { items: [], nextCursor: null };
    else throw new Error("Unexpected read " + path);
    return Response.json(value, { headers: { "X-Account-ID": requestOwner } });
  });
  // A long default makes accidental cache reuse for editor revisions observable.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <AppDialogProvider>
          <HomePage />
        </AppDialogProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  return {
    dayReads,
    client,
    updateSeries(revision: number) {
      seriesRevision = revision;
      return client.invalidateQueries({ queryKey: [owner, "series"] });
    },
    switchOwner() {
      owner = "second";
      window.dispatchEvent(new Event("focus"));
    },
  };
}
it("uses the calendar summary until the user requests full details", async () => {
  const app = workspace(vi.fn(), { summary: true });
  await screen.findByText(/2 of 5 tasks complete/);
  expect(app.dayReads).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Open calendar day" }));
  await screen.findByRole("button", { name: /Snapshot title/ });
  expect(app.dayReads).toEqual(["first"]);
});

async function selectDayTask() {
  fireEvent.click(
    await screen.findByRole("button", { name: "Open calendar day" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: /Snapshot title/ }),
  );
  await screen.findByRole("heading", { name: "Snapshot title" });
}
it("shares today's analytics across the day panel and task history within each account", async () => {
  const day = Promise.withResolvers<void>();
  const app = workspace(vi.fn(), { dayReady: day.promise });
  fireEvent.click(
    await screen.findByRole("button", { name: "Open calendar day" }),
  );
  await act(async () => {
    day.resolve();
  });
  fireEvent.click(
    await screen.findByRole("button", { name: /Snapshot title/ }),
  );
  expect(await screen.findByText("first group")).toBeVisible();
  expect(app.dayReads).toEqual(["first"]);
  act(() => app.switchOwner());
  await waitFor(() => expect(screen.queryByText("first group")).toBeNull());
  await selectDayTask();
  expect(await screen.findByText("second group")).toBeVisible();
  expect(app.dayReads).toEqual(["first", "second"]);
});
it("opens a live task editor with the fetched task revision", async () => {
  const read = vi
    .fn()
    .mockResolvedValue({ ...task, title: "Fresh title", revision: 8 });
  const app = workspace(read, { finalized: false });
  app.client.setQueryData(["first", "task", "/tasks/one"], task);
  await selectDayTask();
  fireEvent.click(screen.getByRole("button", { name: "Edit task" }));
  expect(await screen.findByDisplayValue("Fresh title")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "My edit" },
  });
  expect(
    JSON.parse(sessionStorage.getItem("focus:draft:first:one")!),
  ).toMatchObject({ baseRevision: 8 });
});
it("keeps a later selection when a resumed draft finishes loading", async () => {
  const pending = Promise.withResolvers<typeof task>();
  const read = vi.fn(() => pending.promise);
  sessionStorage.setItem(
    "focus:draft:first:one",
    JSON.stringify({ draft: { title: "Draft title" }, baseRevision: 4 }),
  );
  workspace(read);
  fireEvent.click(await screen.findByRole("button", { name: "Resume draft" }));
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await selectDayTask();
  await act(async () => {
    pending.resolve(task);
  });
  expect(screen.getByRole("heading", { name: "Snapshot title" })).toBeVisible();
  expect(screen.queryByLabelText("Task title")).toBeNull();
});

it("shares the series response and keeps the restored draft revision during refetch", async () => {
  const current = { ...task, seriesId: "recurring" };
  const app = workspace(vi.fn().mockResolvedValue(current), {
    finalized: false,
    recurring: true,
  });
  sessionStorage.setItem(
    "focus:draft:first:one",
    JSON.stringify({
      draft: { title: "Restored title" },
      baseRevision: 2,
      seriesRevision: 3,
    }),
  );
  await selectDayTask();
  await screen.findByText("Every day", { exact: false });
  fireEvent.click(screen.getByRole("button", { name: "Edit task" }));
  expect(await screen.findByDisplayValue("Restored title")).toBeVisible();
  await waitFor(() =>
    expect(screen.getByLabelText("Repeat")).toHaveValue("daily"),
  );
  const seriesReads = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) =>
        (url instanceof Request ? url.url : String(url)).endsWith(
          "/series/recurring",
        ),
      ).length;
  expect(seriesReads()).toBe(1);
  await act(async () => {
    await app.updateSeries(7);
  });
  expect(seriesReads()).toBe(2);
  const stored = JSON.parse(sessionStorage.getItem("focus:draft:first:one")!);
  expect(stored).toMatchObject({ baseRevision: 2, seriesRevision: 3 });
});

it("discards a draft even if its pending resume finishes while confirming", async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const pending = Promise.withResolvers<typeof task>();
  const read = vi.fn(() => pending.promise);
  sessionStorage.setItem(
    "focus:draft:first:one",
    JSON.stringify({ draft: { title: "Discard me" }, baseRevision: 4 }),
  );
  workspace(read);
  fireEvent.click(await screen.findByRole("button", { name: "Resume draft" }));
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  await act(async () => {
    pending.resolve(task);
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard drafts" }),
  );
  await screen.findByText("Drafts discarded.");
  expect(screen.queryByLabelText("Task title")).toBeNull();
  expect(sessionStorage.getItem("focus:draft:first:one")).toBeNull();
});

it("restarts a cancelled current-task read while the selection is current", async () => {
  const pending = Promise.withResolvers<typeof task>();
  const read = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ ...task, title: "Refetched title" });
  const app = workspace(read, { finalized: false });
  await selectDayTask();
  fireEvent.click(screen.getByRole("button", { name: "Edit task" }));
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await act(async () => {
    await app.client.cancelQueries({
      queryKey: ["first", "task", "/tasks/one"],
    });
  });
  expect(await screen.findByDisplayValue("Refetched title")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

it("does not restart a cancelled read after another task selection", async () => {
  const pending = Promise.withResolvers<typeof task>();
  const read = vi.fn(() => pending.promise);
  sessionStorage.setItem(
    "focus:draft:first:one",
    JSON.stringify({
      draft: { title: "Draft title" },
      baseRevision: 4,
    }),
  );
  const app = workspace(read);
  fireEvent.click(await screen.findByRole("button", { name: "Resume draft" }));
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await selectDayTask();
  await act(async () => {
    await app.client.cancelQueries({
      queryKey: ["first", "task", "/tasks/one"],
    });
  });
  expect(read).toHaveBeenCalledOnce();
  expect(screen.getByRole("heading", { name: "Snapshot title" })).toBeVisible();
});

it("saves auto-hide immediately from the Tasks page", async () => {
  workspace(vi.fn());
  fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
  const toggle = await screen.findByRole("switch", {
    name: "Auto-hide past recurring tasks",
  });
  for (const checked of [true, false]) {
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(toggle).toBeEnabled();
      expect(toggle).toHaveAttribute("aria-checked", String(checked));
    });
  }
});

it.each([
  ["Hide", "overdue/hide"],
  ["Show", "visibility/show"],
])("retries %s with the original task command", async (action, route) => {
  const writes = vi
    .fn<(path: string, request: RequestInit) => Response>()
    .mockReturnValueOnce(
      Response.json({ error: { message: "Uncertain write" } }, { status: 500 }),
    )
    .mockReturnValueOnce(
      Response.json({ ok: true }, { headers: { "X-Account-ID": "first" } }),
    );
  workspace(vi.fn(), { recurring: true, visibilityRequest: writes });
  fireEvent.click(await screen.findByRole("button", { name: "Tasks" }));
  if (action === "Show")
    fireEvent.change(
      await screen.findByRole("combobox", { name: "Task view" }),
      { target: { value: "hidden" } },
    );
  const button = await screen.findByRole("button", {
    name: action + " Snapshot title",
  });
  fireEvent.click(button);
  const retry = await screen.findByRole("button", { name: "Retry request" });
  expect(button).toBeDisabled();
  fireEvent.click(retry);
  await waitFor(() => expect(button).toBeEnabled());
  expect(writes).toHaveBeenCalledTimes(2);
  const [first, second] = writes.mock.calls;
  expect(first![0]).toBe("/tasks/one/" + route);
  expect(new Headers(first![1].headers).get("Idempotency-Key")).toBeTruthy();
  expect(second).toEqual(first);
});

it("keeps the Calendar badge warm but stops range and backlog reads after leaving Calendar", async () => {
  const app = workspace(vi.fn());
  await screen.findByRole("button", { name: "Open calendar day" });
  const reads = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) =>
        /calendar\?|tasks\?view=unscheduled/.test(
          url instanceof Request ? url.url : String(url),
        ),
      );
  await waitFor(() => expect(reads()).toHaveLength(2));
  fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
  await act(async () => {
    await app.client.invalidateQueries({ queryKey: ["first"] });
  });
  expect(reads()).toHaveLength(2);
});

it("aborts the saved UUID lookup when leaving an open backlog for Settings", async () => {
  localStorage.setItem(
    "focus:first:task-order",
    JSON.stringify(["ffffffff-ffff-ffff-ffff-ffffffffffff"]),
  );
  const next = Promise.withResolvers<unknown>();
  let signal: AbortSignal | null | undefined;
  const backlog = vi.fn(async (path: string, request: RequestInit) => {
    if (!path.includes("ids=ffffffff-ffff-ffff-ffff-ffffffffffff"))
      return { items: [], nextCursor: "a" };
    signal = request.signal;
    return next.promise;
  });
  try {
    const app = workspace(vi.fn(), { backlog });
    await screen.findByRole("button", { name: "Open calendar day" });
    fireEvent.click(await screen.findByText(/Without a date/));
    await waitFor(() => expect(signal?.aborted).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    await waitFor(() => expect(signal?.aborted).toBe(true));
    await act(async () => {
      next.resolve({ items: [], nextCursor: "b" });
      await app.client.invalidateQueries({
        queryKey: ["first", "unscheduled"],
      });
    });
    expect(backlog).toHaveBeenCalledTimes(2);
  } finally {
    localStorage.removeItem("focus:first:task-order");
  }
});
