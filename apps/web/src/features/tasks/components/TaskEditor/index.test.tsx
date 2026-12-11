import { requiredAt } from "../../../../../tests/requiredAt";
import { beforeEach, it, expect, vi } from "vitest";
import {
  act,
  render as renderView,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { taskPayload } from "../../utils/taskPayload";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { AppDialogProvider } from "../../../../shared/components/AppDialog";
import { QueryProvider } from "../../../../shared/components/QueryProvider";
import { TaskEditor } from "./index";
import { apiFetch, ApiError } from "../../../../shared/api/apiClient";

vi.mock("../../../auth/components/SessionProvider", () => ({
  useSession: () => ({ session: { user: { id: "user-one" } }, read: apiFetch }),
}));
const render = (view: ReactElement) =>
  renderView(view, { wrapper: QueryProvider });
beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
const base = {
  zone: "Asia/Tokyo",
  owner: "user-one",
  groups: [],
  disabled: false,
  onClose: vi.fn(),
  onSaved: vi.fn(),
};
it("saves a title-only task without requiring Pomodoro", async () => {
  const save = vi.fn().mockResolvedValue({});
  render(<TaskEditor {...base} execute={save} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Read" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[1].body).toMatchObject({
    title: "Read",
    estimatedPomodoros: null,
    scheduledDate: null,
  });
});
it("shows recurrence summary and preserves input after failed save", async () => {
  const save = vi.fn().mockRejectedValue(new Error("Try again"));
  render(<TaskEditor {...base} execute={save} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Write" },
  });
  fireEvent.change(screen.getByLabelText("Scheduled date"), {
    target: { value: "2026-10-21" },
  });
  fireEvent.change(screen.getByLabelText("Repeat"), {
    target: { value: "interval" },
  });
  fireEvent.change(screen.getByLabelText("Repeat until (inclusive)"), {
    target: { value: "2026-10-23" },
  });
  expect(
    screen.getByText("Every 2 days · through Oct 23, 2026 (inclusive)"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await screen.findByText("Try again");
  expect(screen.getByLabelText("Task title")).toHaveValue("Write");
});
it("restores drafts only for their owner", () => {
  const save = vi.fn();
  const { unmount } = render(<TaskEditor {...base} execute={save} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Private draft" },
  });
  unmount();
  const other = render(
    <TaskEditor {...base} owner="user-two" execute={save} />,
  );
  expect(screen.getByLabelText("Task title")).toHaveValue("");
  other.unmount();
  render(<TaskEditor {...base} execute={save} />);
  expect(screen.getByLabelText("Task title")).toHaveValue("Private draft");
});
it("keeps the original revision when restoring an edited draft", async () => {
  const task = {
    id: "task-1",
    title: "Original",
    description: "",
    groupId: null,
    priority: "medium" as const,
    scheduledDate: null,
    startTime: null,
    endTime: null,
    deadline: null,
    estimatedPomodoros: null,
    status: "incomplete" as const,
    revision: 1,
    createdAt: "",
    updatedAt: "",
    seriesId: null,
    originalOccurrenceDate: null,
  };
  const save = vi.fn().mockResolvedValue({});
  const first = render(<TaskEditor {...base} task={task} execute={save} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "My draft" },
  });
  first.unmount();
  render(
    <TaskEditor
      {...base}
      task={{ ...task, title: "Edited elsewhere", revision: 2 }}
      execute={save}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[1].body.expectedRevision).toBe(1);
});
it("does not remove another editor draft when an unmounted save completes", async () => {
  let finish!: (value: unknown) => void;
  const save = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const saved = vi.fn();
  const editor = render(
    <TaskEditor {...base} execute={save as never} onSaved={saved} />,
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Slow task A" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  editor.unmount();
  sessionStorage.setItem(
    "focus:draft:user-one:new",
    JSON.stringify({ draft: { title: "New task B" } }),
  );
  finish({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(saved).not.toHaveBeenCalled();
  expect(sessionStorage.getItem("focus:draft:user-one:new")).toContain(
    "New task B",
  );
});

it("changes the calendar slot without replacing draft content", async () => {
  const editor = render(
    <TaskEditor
      {...base}
      execute={vi.fn()}
      seed={{
        scheduledDate: "2026-10-24",
        startTime: "09:00",
        endTime: "09:30",
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Keep this title" },
  });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Keep these notes" },
  });
  editor.rerender(
    <TaskEditor
      {...base}
      execute={vi.fn()}
      seed={{
        scheduledDate: "2026-10-25",
        startTime: "11:00",
        endTime: "12:00",
      }}
    />,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Start time")).toHaveValue("11:00"),
  );
  expect(screen.getByLabelText("Task title")).toHaveValue("Keep this title");
  expect(screen.getByLabelText("Description")).toHaveValue("Keep these notes");
  expect(screen.getByLabelText("Scheduled date")).toHaveValue("2026-10-25");
  expect(screen.getByLabelText("End time")).toHaveValue("12:00");
});
it("tracks description-only edits and becomes clean when reverted", async () => {
  const state = vi.fn();
  render(<TaskEditor {...base} execute={vi.fn()} onStateChange={state} />);
  await waitFor(() =>
    expect(state).toHaveBeenLastCalledWith({ dirty: false, blocked: false }),
  );
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Notes without a title" },
  });
  await waitFor(() =>
    expect(state).toHaveBeenLastCalledWith({ dirty: true, blocked: false }),
  );
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "" },
  });
  await waitFor(() =>
    expect(state).toHaveBeenLastCalledWith({ dirty: false, blocked: false }),
  );
});
it("keeps uncertain save contents and schedule fixed when another slot is selected", async () => {
  const execute = vi.fn().mockRejectedValue(new TypeError("Lost response"));
  const editor = render(
    <TaskEditor
      {...base}
      execute={execute}
      seed={{
        scheduledDate: "2026-10-24",
        startTime: "09:00",
        endTime: "09:30",
      }}
    />,
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Pending task" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await screen.findByRole("button", { name: "Retry save" });
  editor.rerender(
    <TaskEditor
      {...base}
      execute={execute}
      seed={{
        scheduledDate: "2026-10-25",
        startTime: "11:00",
        endTime: "12:00",
      }}
    />,
  );
  expect(screen.getByLabelText("Start time")).toHaveValue("09:00");
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)).toEqual(
    requiredAt(execute.mock.calls, 0),
  );
});

it("places schedule validation beside the invalid end time", async () => {
  render(
    <TaskEditor
      {...base}
      execute={vi.fn()}
      seed={{
        title: "Read",
        scheduledDate: "2030-10-26",
        startTime: "10:00",
        endTime: "09:00",
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  const alert = await screen.findByRole("alert");
  expect(screen.getByLabelText("End time").nextElementSibling).toBe(alert);
});

it("clears its confirmed pending draft after navigating away during save", async () => {
  let finish!: (value: unknown) => void;
  const execute = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const editor = render(<TaskEditor {...base} execute={execute as never} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Save while leaving" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(execute).toHaveBeenCalled());
  editor.unmount();
  finish({});
  await waitFor(() =>
    expect(sessionStorage.getItem("focus:draft:user-one:new")).toBeNull(),
  );
});

it("plans focus with a custom session length without changing the scheduled interval", async () => {
  const save = vi.fn().mockResolvedValue({});
  render(
    <TaskEditor
      {...base}
      execute={save}
      seed={{
        title: "Read",
        scheduledDate: "2026-10-20",
        startTime: "09:00",
        endTime: "10:00",
      }}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox", { name: "Plan focus" }));
  fireEvent.change(screen.getByLabelText("Planned Pomodoros"), {
    target: { value: "3" },
  });
  fireEvent.change(screen.getByLabelText("Session length (minutes)"), {
    target: { value: "40" },
  });
  expect(
    screen.getByRole("status", { name: "Total focus time" }),
  ).toHaveTextContent("120 min");
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[1].body).toMatchObject({
    estimatedPomodoros: 3,
    focusMinutes: 40,
    scheduledDate: "2026-10-20",
    startTime: "09:00",
    endTime: "10:00",
  });
});

it.each([
  ["daily", 1, 2],
  ["interval", 5, 5],
] as const)(
  "keeps a valid interval when editing a %s series",
  async (cadence, intervalDays, expected) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              timezone: "Asia/Tokyo",
              scheduledDate: "2030-10-20",
              originalOccurrenceDate: "2030-10-20",
              hasHistoricalAttribution: false,
              hasFocusSessions: false,
              cadence,
              intervalDays,
              endDate: null,
              revision: 1,
            }),
            { headers: { "X-Account-ID": base.owner } },
          ),
      ),
    );
    try {
      render(
        <TaskEditor
          {...base}
          execute={vi.fn()}
          task={{
            id: "recurring-task",
            title: "Repeat",
            description: "",
            groupId: null,
            priority: "medium",
            scheduledDate: "2030-10-20",
            startTime: null,
            endTime: null,
            deadline: null,
            estimatedPomodoros: null,
            status: "incomplete",
            revision: 1,
            createdAt: "",
            updatedAt: "",
            seriesId: "series-one",
            originalOccurrenceDate: "2030-10-20",
          }}
        />,
      );
      await waitFor(() =>
        expect(screen.getByLabelText("Repeat")).toHaveValue(cadence),
      );
      if (cadence === "daily")
        fireEvent.change(screen.getByLabelText("Repeat"), {
          target: { value: "interval" },
        });
      else
        fireEvent.change(screen.getByLabelText("Repeat until (inclusive)"), {
          target: { value: "2030-10-30" },
        });
      expect(screen.getByLabelText("Every (days)")).toHaveValue(expected);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("sends only changed fields for a following edit", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            timezone: "Asia/Tokyo",
            scheduledDate: "2030-10-20",
            originalOccurrenceDate: "2030-10-20",
            hasHistoricalAttribution: false,
            hasFocusSessions: false,
            cadence: "daily",
            intervalDays: 1,
            endDate: null,
            revision: 1,
          }),
          { headers: { "X-Account-ID": base.owner } },
        ),
    ),
  );
  try {
    const save = vi.fn().mockResolvedValue({});
    render(
      <TaskEditor
        {...base}
        execute={save}
        task={{
          id: "dirty-tail",
          title: "Repeat",
          description: "",
          groupId: null,
          priority: "medium",
          scheduledDate: "2030-10-20",
          startTime: null,
          endTime: null,
          deadline: null,
          estimatedPomodoros: null,
          status: "incomplete",
          revision: 1,
          createdAt: "",
          updatedAt: "",
          seriesId: "dirty-series",
          originalOccurrenceDate: "2030-10-20",
        }}
      />,
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Repeat")).toHaveValue("daily"),
    );
    fireEvent.change(screen.getByLabelText("Task title"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.click(screen.getByRole("button", { name: "This and following" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(requiredAt(save.mock.calls, 0)[1].body).toEqual({
      title: "Renamed",
      expectedRevision: 1,
      scope: "following",
      expectedSeriesRevision: 1,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

it("emits the task draft independently of calendar preview types", async () => {
  const onDraftChange = vi.fn();
  render(
    <TaskEditor {...base} execute={vi.fn()} onDraftChange={onDraftChange} />,
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Draft title" },
  });
  await waitFor(() =>
    expect(onDraftChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Draft title" }),
    ),
  );
});

it("restores an uncertain recurring create and retries its exact command", async () => {
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValue({});
  const first = render(<TaskEditor {...base} execute={execute} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Recurring draft" },
  });
  fireEvent.change(screen.getByLabelText("Scheduled date"), {
    target: { value: "2030-03-10" },
  });
  fireEvent.change(screen.getByLabelText("Repeat"), {
    target: { value: "daily" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await screen.findByRole("button", { name: "Retry save" });
  const original = requiredAt(execute.mock.calls, 0);
  expect(original[0]).toBe("/series");
  first.unmount();
  render(
    <TaskEditor
      {...base}
      execute={execute}
      seed={{ scheduledDate: "2030-03-11" }}
    />,
  );
  expect(screen.getByLabelText("Scheduled date")).toHaveValue("2030-03-10");
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)).toEqual(original);
});

it("shows the account timezone and submits an overnight end date", async () => {
  const save = vi.fn().mockResolvedValue({});
  render(
    <TaskEditor
      {...base}
      execute={save}
      seed={{
        title: "Night shift",
        scheduledDate: "2030-11-22",
        startTime: "23:30",
        endTime: "01:00",
      }}
    />,
  );
  const endDate = screen.getByLabelText("Scheduled end date");
  expect(endDate).toHaveValue("2030-11-22");
  expect(screen.getByText(/Times use Asia\/Tokyo/)).toBeVisible();
  fireEvent.change(endDate, { target: { value: "2030-11-23" } });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[1].body).toMatchObject({
    scheduledDate: "2030-11-22",
    scheduledEndDate: "2030-11-23",
    startTime: "23:30",
    endTime: "01:00",
  });
});

it("preserves an interval through the repeated DST hour during a content-only edit", async () => {
  const save = vi.fn().mockResolvedValue({});
  render(
    <TaskEditor
      {...base}
      zone="America/New_York"
      execute={save}
      task={{
        id: "dst-fold",
        title: "Night shift",
        description: "",
        groupId: null,
        priority: "medium",
        scheduledDate: "2026-11-01",
        scheduledStartAt: "2026-11-01T05:45:00Z",
        scheduledEndAt: "2026-11-01T06:15:00Z",
        startTime: "01:45",
        endTime: "01:15",
        deadline: "2026-11-01T06:30:00Z",
        estimatedPomodoros: null,
        status: "incomplete",
        revision: 1,
        createdAt: "",
        updatedAt: "",
        seriesId: null,
        originalOccurrenceDate: null,
      }}
    />,
  );
  expect(screen.getByLabelText("End time")).toHaveValue("01:15");
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Renamed shift" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const body = requiredAt(save.mock.calls, 0)[1].body;
  expect(body.title).toBe("Renamed shift");
  expect(body).not.toHaveProperty("deadline");
  for (const key of [
    "scheduledDate",
    "scheduledEndDate",
    "startTime",
    "endTime",
  ])
    expect(body).not.toHaveProperty(key);
});

it("keeps the initiating label while saving and retrying", async () => {
  let reject!: (error: Error) => void;
  const execute = vi.fn(() => {
    return new Promise<never>((_, fail) => {
      reject = fail;
    });
  });
  const props = { ...base, owner: "label", execute: execute as never };
  render(<TaskEditor {...props} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Read" },
  });
  const create = screen.getByRole("button", { name: "Create task" });
  fireEvent.click(create);
  expect(create).toHaveAccessibleName("Create task");
  expect(create).toHaveAttribute("aria-busy", "true");
  expect(create).toBeDisabled();
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  await act(async () => reject(new TypeError("Lost response")));
  const retry = screen.getByRole("button", { name: "Retry save" });
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  expect(retry).toHaveAccessibleName("Retry save");
  expect(retry).toHaveAttribute("aria-busy", "true");
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  await act(async () => reject(new TypeError("Still offline")));
  expect(retry).toBeEnabled();
  expect(requiredAt(execute.mock.calls, 1)).toEqual(
    requiredAt(execute.mock.calls, 0),
  );
});

it("restores a legacy submitted draft and sends exactly its stored request on explicit retry", async () => {
  const draft = { title: "Old pending task", deadline: "2026-12-10T12:00" };
  const options = {
    key: "legacy-task-save-key",
    method: "POST",
    body: taskPayload(draft, "Pacific/Honolulu"),
  };
  const key = "focus:draft:user-one:new";
  sessionStorage.setItem(
    key,
    JSON.stringify({
      draft,
      baseline: { title: "" },
      pending: { path: "/tasks", options },
    }),
  );
  const execute = vi.fn().mockResolvedValue({});
  render(<TaskEditor {...base} execute={execute} />);
  expect(screen.getByLabelText("Task title")).toBeDisabled();
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() =>
    expect(execute).toHaveBeenCalledWith(
      "/tasks",
      expect.objectContaining({ ...options, owner: "user-one" }),
    ),
  );
  await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
});

it.each(["current", "legacy"])(
  "keeps newer unsaved edits when retry confirms a %s request",
  async (format) => {
    const saved = vi.fn();
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Disconnected"))
      .mockResolvedValue({});
    const first = render(
      <TaskEditor {...base} execute={execute} onSaved={saved} />,
    );
    fireEvent.change(screen.getByLabelText("Task title"), {
      target: { value: "Submitted" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    await screen.findByText(/has not been confirmed/);
    first.unmount();
    const key = "focus:draft:user-one:new";
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    stored.draft.title = "Later edit";
    if (format === "legacy") {
      const [path, { key: id, method, body }] = requiredAt(
        execute.mock.calls,
        0,
      );
      sessionStorage.setItem(
        key,
        JSON.stringify({
          draft: stored.draft,
          baseline: stored.baseline,
          pending: { path, options: { key: id, method, body } },
        }),
      );
    } else sessionStorage.setItem(key, JSON.stringify(stored));
    render(<TaskEditor {...base} execute={execute} onSaved={saved} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Task title")).toBeEnabled(),
    );
    expect(requiredAt(execute.mock.calls, 1)).toEqual(
      requiredAt(execute.mock.calls, 0),
    );
    expect(JSON.parse(sessionStorage.getItem(key)!)).toMatchObject({
      draft: { title: "Later edit" },
    });
    expect(saved).not.toHaveBeenCalled();
  },
);

it("keeps edits made after a revision conflict across reopening", async () => {
  const save = vi
    .fn()
    .mockRejectedValue(new ApiError(409, "Changed", "revision_conflict"));
  const first = render(<TaskEditor {...base} execute={save} />);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Submitted" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await screen.findByRole("button", { name: "Discard draft and reload" });
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Keep my correction" },
  });
  first.unmount();
  render(<TaskEditor {...base} execute={save} />);
  expect(screen.getByLabelText("Task title")).toHaveValue("Keep my correction");
  expect(screen.getByRole("button", { name: "Create task" })).toBeDisabled();
});
it("identifies a rejected server field and allows a corrected save", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(
      new ApiError(422, "Title is too long.", "validation"),
    )
    .mockResolvedValue({});
  render(<TaskEditor {...base} execute={save} />);
  const title = screen.getByLabelText("Task title");
  fireEvent.change(title, { target: { value: "Original" } });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(title).toHaveAttribute("aria-invalid", "true"));
  expect(await screen.findByText("Title is too long.")).toBeVisible();
  fireEvent.change(title, { target: { value: "Corrected" } });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(requiredAt(save.mock.calls, 1)[1].body.title).toBe("Corrected");
  expect(requiredAt(save.mock.calls, 1)[1].key).not.toBe(
    requiredAt(save.mock.calls, 0)[1].key,
  );
});

it("closes the recovered editor when its already in-flight create succeeds", async () => {
  let finish!: (value: unknown) => void;
  const execute = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const client = new QueryClient();
  const originalSaved = vi.fn(),
    reopenedSaved = vi.fn();
  const editor = (onSaved: () => void) =>
    renderView(
      <QueryClientProvider client={client}>
        <TaskEditor {...base} execute={execute as never} onSaved={onSaved} />
      </QueryClientProvider>,
    );
  const first = editor(originalSaved);
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "In flight" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  first.unmount();
  editor(reopenedSaved);
  expect(screen.getByRole("button", { name: "Create task" })).toBeDisabled();
  await act(async () => finish({}));
  await waitFor(() =>
    expect(reopenedSaved).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "In flight" }),
    ),
  );
  expect(originalSaved).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("keeps an unreadable saved draft until the user confirms discarding it", async () => {
  const key = "focus:draft:user-one:new";
  sessionStorage.setItem(key, "not JSON");
  const save = vi.fn(),
    saved = vi.fn();
  render(
    <AppDialogProvider>
      <TaskEditor {...base} execute={save} onSaved={saved} />
    </AppDialogProvider>,
  );
  expect(screen.getByLabelText("Task title")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Create task" })).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Discard draft and reload" }),
  );
  expect(sessionStorage.getItem(key)).toBe("not JSON");
  fireEvent.click(
    await screen.findByRole("button", { name: "Discard and reload" }),
  );
  await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull());
  expect(saved).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
});
