import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TaskEditor } from "./index";
import { apiFetch } from "../../../../shared/api/apiClient";
import type { Task } from "../../../../shared/api/domainTypes";

vi.mock("../../../auth/components/SessionProvider", () => ({
  useSession: () => ({
    session: { user: { id: "past-editor" } },
    read: apiFetch,
  }),
}));
const task: Task = {
  id: "past-task",
  title: "Practice",
  description: "",
  groupId: null,
  priority: "medium",
  scheduledDate: "2030-12-10",
  startTime: null,
  endTime: null,
  deadline: null,
  estimatedPomodoros: null,
  status: "incomplete",
  revision: 1,
  createdAt: "",
  updatedAt: "",
  seriesId: "series",
  originalOccurrenceDate: "2030-12-10",
};
let fetchedTask: Task = task;
let seriesZone = "UTC";
let historical = false;
let focused = false;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2030-12-10T12:00:00Z"));
  fetchedTask = task;
  seriesZone = "UTC";
  historical = false;
  focused = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes("/series/")
              ? {
                  id: "series",
                  cadence: "daily",
                  intervalDays: 1,
                  endDate: "2031-01-01",
                  revision: 1,
                  timezone: seriesZone,
                }
              : {
                  ...fetchedTask,
                  hasHistoricalAttribution: historical,
                  hasFocusSessions: focused,
                },
          ),
          { headers: { "X-Account-ID": "past-editor" } },
        ),
    ),
  );
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() {
      this.open = false;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function editor(overrides: Partial<Task> = {}, zone = "UTC") {
  fetchedTask = { ...fetchedTask, ...overrides };
  const execute = vi.fn().mockResolvedValue({});
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TaskEditor
        owner="past-editor"
        zone={zone}
        groups={[]}
        task={{ ...task, ...overrides }}
        disabled={false}
        execute={execute}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return execute;
}
it.each([
  [
    "past original moved into future",
    { originalOccurrenceDate: "2030-12-09", scheduledDate: "2030-12-11" },
  ],
  [
    "future original moved into past",
    { originalOccurrenceDate: "2030-12-11", scheduledDate: "2030-12-09" },
  ],
] as const)("saves only one occurrence for %s", async (_, overrides) => {
  const execute = editor(overrides);
  expect(await screen.findByText(/Past occurrence/)).toBeVisible();
  await screen.findByDisplayValue(/Every day/);
  expect(screen.queryByText(/Every day/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Repeat" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Repeat until (inclusive)"),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Updated practice" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Dismiss repeating task notice" }),
  );
  expect(screen.queryByText(/Past occurrence/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Task title")).toHaveValue("Updated practice");
  fireEvent.change(screen.getByLabelText("Scheduled date"), {
    target: { value: "2030-12-15" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save this occurrence" }));
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body).toMatchObject({
    title: "Updated practice",
    scheduledDate: "2030-12-15",
    scope: "one",
  });
  expect(execute.mock.calls[0]?.[1].body).not.toHaveProperty("recurrence");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it.each(["historical", "focus"])(
  "keeps current %s tasks occurrence-only",
  async (protection) => {
    historical = protection === "historical";
    focused = protection === "focus";
    const execute = editor();
    const save = await screen.findByRole("button", {
      name: "Save this occurrence",
    });
    fireEvent.click(save);
    await waitFor(() => expect(execute).toHaveBeenCalled());
    expect(execute.mock.calls[0]?.[1].body.scope).toBe("one");
    expect(
      screen.queryByRole("combobox", { name: "Repeat" }),
    ).not.toBeInTheDocument();
  },
);
it("uses the series timezone for the original date", async () => {
  seriesZone = "Pacific/Kiritimati";
  editor({}, "Pacific/Honolulu");
  expect(await screen.findByText(/Past occurrence/)).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Save this occurrence" }),
  ).toBeEnabled();
});
it("keeps following edits available for eligible current occurrences", async () => {
  const execute = editor();
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Repeat" })).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Future title" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "This and following" }),
  );
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body.scope).toBe("following");
});
it("does not apply a recovered recurrence draft to a past occurrence", async () => {
  sessionStorage.setItem(
    "focus:draft:past-editor:past-task",
    JSON.stringify({
      draft: {
        title: "Recovered title",
        scheduledDate: "2030-12-09",
        cadence: "interval",
        intervalDays: 1,
      },
      baseline: { title: "Practice", scheduledDate: "2030-12-09" },
      baseRevision: 1,
      seriesRevision: 1,
    }),
  );
  const execute = editor({
    scheduledDate: "2030-12-09",
    originalOccurrenceDate: "2030-12-09",
  });
  await screen.findByDisplayValue(/Every day/);
  expect(screen.queryByText(/Every day/)).not.toBeInTheDocument();
  expect(screen.getByText(/repeat changes.*not.*applied/i)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save this occurrence" }));
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body).not.toHaveProperty("recurrence");
});

it("uses current task detail when another tab completes the occurrence", async () => {
  fetchedTask = { ...task, status: "complete" };
  const execute = editor();
  fireEvent.click(
    await screen.findByRole("button", { name: "Save this occurrence" }),
  );
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body.scope).toBe("one");
});

it("switches to occurrence-only after midnight while the editor is open", async () => {
  editor();
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Repeat" })).toBeEnabled(),
  );
  vi.setSystemTime(new Date("2030-12-11T00:01:00Z"));
  fireEvent(window, new Event("focus"));
  expect(
    await screen.findByRole("button", { name: "Save this occurrence" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("combobox", { name: "Repeat" }),
  ).not.toBeInTheDocument();
});

it("retries the exact uncertain following command after the occurrence becomes past", async () => {
  const execute = editor();
  execute.mockRejectedValueOnce(new TypeError("Response lost"));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Repeat" })).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Submitted tail" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "This and following" }),
  );
  await screen.findByRole("button", { name: "Retry save" });
  vi.setSystemTime(new Date("2030-12-11T00:01:00Z"));
  fireEvent(window, new Event("focus"));
  await screen.findByText(/Past occurrence/);
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0]);
  expect(execute.mock.calls[1]?.[1].body.scope).toBe("following");
});

it("allows individual saving after metadata failure and restores repeat editing on retry", async () => {
  const fetch = vi.mocked(globalThis.fetch);
  const original = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    if ((url instanceof Request ? url.url : url.toString()).includes("/tasks/"))
      throw new TypeError("Offline");
    return original(url, options);
  });
  editor();
  expect(
    await screen.findByRole("button", { name: "Save this occurrence" }),
  ).toBeEnabled();
  expect(screen.getByRole("alert")).toHaveTextContent("could not be checked");
  fetch.mockImplementation(original);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry repeat settings" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Repeat" })).toBeEnabled(),
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
});

it("saves only one when an untimed schedule is past in the series timezone", async () => {
  seriesZone = "Pacific/Kiritimati";
  const execute = editor(
    { originalOccurrenceDate: "2030-12-11", scheduledDate: "2030-12-10" },
    "Pacific/Honolulu",
  );
  await screen.findByText(/Past occurrence/);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Renamed untimed task" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save this occurrence" }));
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body.scope).toBe("one");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("projects timed schedules before checking the series day", async () => {
  seriesZone = "Pacific/Kiritimati";
  const execute = editor(
    {
      originalOccurrenceDate: "2030-12-11",
      scheduledDate: "2030-12-10",
      startTime: "02:30",
      endTime: "03:00",
      scheduledStartAt: "2030-12-10T12:30:00Z",
      scheduledEndAt: "2030-12-10T13:00:00Z",
    },
    "Pacific/Honolulu",
  );
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Repeat" })).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Renamed timed task" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "This and following" }),
  );
  await waitFor(() => expect(execute).toHaveBeenCalled());
  expect(execute.mock.calls[0]?.[1].body.scope).toBe("following");
});

it.each([false, true])(
  "keeps an unscheduled occurrence individual when restoring date=%s",
  async (restoreDate) => {
    const execute = editor({ scheduledDate: null });
    const save = await screen.findByRole("button", {
      name: "Save this occurrence",
    });
    await screen.findByText(/Save a scheduled date for this occurrence first/);
    if (restoreDate)
      fireEvent.change(screen.getByLabelText("Scheduled date"), {
        target: { value: "2030-12-11" },
      });
    fireEvent.change(screen.getByLabelText("Task title"), {
      target: { value: "Unscheduled occurrence" },
    });
    fireEvent.click(save);
    await waitFor(() => expect(execute).toHaveBeenCalled());
    expect(execute.mock.calls[0]?.[1].body.scope).toBe("one");
    if (restoreDate)
      expect(execute.mock.calls[0]?.[1].body.scheduledDate).toBe("2030-12-11");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Repeat" }),
    ).not.toBeInTheDocument();
  },
);
