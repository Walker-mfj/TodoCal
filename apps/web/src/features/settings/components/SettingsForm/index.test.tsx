import { requiredAt } from "../../../../../tests/requiredAt";
import { it, expect, vi } from "vitest";
import {
  render as renderWithProvider,
  act,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { sessionStore } from "../../../../shared/utils/sessionStorage";
import { canonicalTimezone } from "../../../../shared/utils/timezone";
import { useState, type ComponentProps, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "../../../../shared/api/apiClient";
import { SettingsForm as WorkspaceSettingsForm } from "./index";
import type { Settings } from "../../../../shared/api/domainTypes";
import { notificationQueryKey } from "../../../notifications";
import { ToastProvider } from "../../../../shared/components/Toast";

function testClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}
function render(
  ui: Parameters<typeof renderWithProvider>[0],
  client = testClient(),
) {
  return renderWithProvider(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    ),
  });
}
function SettingsForm(props: ComponentProps<typeof WorkspaceSettingsForm>) {
  const [published, setPublished] = useState<Settings | null>(null);
  return (
    <WorkspaceSettingsForm
      {...props}
      settings={
        published && published.revision >= props.settings.revision
          ? published
          : props.settings
      }
      publishSettings={(owner, saved) => {
        setPublished((old) =>
          old && old.revision > saved.revision ? old : saved,
        );
        props.publishSettings(owner, saved);
      }}
    />
  );
}
function sectionSummary(name: string) {
  return screen
    .getByText(name, { selector: "summary .group-title" })
    .closest("summary")!;
}

async function openSections() {
  await screen.findByLabelText("Scheduled task reminders");
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  for (const name of ["Focus & sound", "Notifications"]) {
    const summary = sectionSummary(name);
    if (!summary.parentElement?.hasAttribute("open")) fireEvent.click(summary);
    await waitFor(() => expect(summary.parentElement).toHaveAttribute("open"));
  }
}

const notifications = {
  publicKey: "",
  subscriptions: [],
  preferences: {
    taskStart: false,
    deadline: false,
    focusComplete: false,
    breakComplete: false,
    leadMinutes: 5,
    quietStart: "",
    quietEnd: "",
    revision: 2,
  },
};
const read = vi
  .fn()
  .mockImplementation(async (path: string) =>
    path === "/settings" ? { ...settings, revision: 5 } : notifications,
  );
const settings = {
  timezone: "Asia/Tokyo",
  appearance: "light" as const,
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sound: true,
  timerSound: "classic" as const,
  soundVolume: 75,
  revision: 4,
};
it("shows the canonical response and keeps ordinary drafts out of storage", async () => {
  const saved = {
    settings: {
      ...settings,
      appearance: "dark" as const,
      timezone: "Asia/Ho_Chi_Minh",
      revision: 9,
    },
    notifications: { ...notifications.preferences, revision: 7 },
  };
  const execute = vi.fn().mockResolvedValue(saved);
  render(
    <SettingsForm
      owner="canonical-response"
      settings={{ ...settings, timezone: "Asia/Saigon" }}
      read={read}
      execute={execute}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  const input = await screen.findByRole("combobox", { name: "Timezone" });
  await waitFor(() => expect(input).toBeEnabled());
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(input).toHaveValue("Asia/Ho_Chi_Minh"));
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(requiredAt(execute.mock.calls, 0)[1].body.settings.timezone).toBe(
    "Asia/Saigon",
  );
  expect(
    sessionStorage.getItem("focus:form:canonical-response:workspace-settings"),
  ).toBeNull();
});
it("persists workspace preferences with the account revision", async () => {
  const save = vi.fn().mockResolvedValue({
    settings: {
      ...settings,
      appearance: "dark",
      revision: 5,
    },
    notifications: { ...notifications.preferences, revision: 3 },
  });
  const publishSettings = vi.fn();
  render(
    <SettingsForm
      read={read}
      owner="owner"
      settings={settings}
      execute={save}
      publishSettings={publishSettings}
      disabled={false}
    />,
  );
  await screen.findByLabelText("Scheduled task reminders");
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[0]).toBe("/settings/workspace");
  expect(requiredAt(save.mock.calls, 0)[1].body.settings).toMatchObject({
    appearance: "dark",
    expectedRevision: 4,
  });
  await waitFor(() =>
    expect(publishSettings).toHaveBeenCalledWith(
      "owner",
      expect.objectContaining({
        appearance: "dark",
        revision: 5,
      }),
    ),
  );
  const toast = await screen.findByText("Changes saved.");
  expect(toast.closest('section[aria-label="Notifications"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByText("Changes saved.")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(save).toHaveBeenCalledTimes(1);
});
it("recovers a conflict without silently replacing the draft", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(
      new ApiError(409, "Changed elsewhere", "revision_conflict"),
    )
    .mockResolvedValue({
      settings: { ...settings, revision: 5 },
      notifications: { ...notifications.preferences, revision: 3 },
    });
  const view = render(
    <SettingsForm
      read={read}
      owner="owner"
      settings={settings}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await screen.findByLabelText("Scheduled task reminders");
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("alert");
  view.rerender(
    <SettingsForm
      read={read}
      owner="owner"
      settings={{ ...settings, revision: 5 }}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Reapply draft to latest settings" }),
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(requiredAt(save.mock.calls, 1)[1].body.settings).toMatchObject({
    appearance: "dark",
    expectedRevision: 5,
  });
});
it("restores settings draft and exact uncertain command for the original account", async () => {
  const save = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(401, "Expired"))
    .mockResolvedValue({
      settings: { ...settings, revision: 5 },
      notifications: { ...notifications.preferences, revision: 3 },
    });
  const view = render(
    <SettingsForm
      read={read}
      owner="owner"
      settings={settings}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await screen.findByLabelText("Scheduled task reminders");
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("alert");
  view.unmount();
  render(
    <SettingsForm
      read={read}
      owner="owner"
      settings={settings}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await screen.findByLabelText("Scheduled task reminders");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled(),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toHaveValue("dark"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(requiredAt(save.mock.calls, 1)[1]).toEqual(
    requiredAt(save.mock.calls, 0)[1],
  );
});

it.each([
  ["Focus minutes", 181, "Focus minutes must be no more than 180."],
  ["Short break minutes", 61, "Short break minutes must be no more than 60."],
  ["Long break minutes", 61, "Long break minutes must be no more than 60."],
  ["Focus minutes", 0, "Focus minutes must be at least 1."],
  [
    "Short break minutes",
    1.5,
    "Check short break minutes and enter a valid value.",
  ],
])(
  "keeps invalid %s input and explains the limit",
  async (label, value, message) => {
    const save = vi.fn();
    render(
      <SettingsForm
        read={read}
        owner="bounds"
        settings={settings}
        execute={save}
        publishSettings={vi.fn()}
        disabled={false}
      />,
    );
    await openSections();
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: String(value) },
    });
    fireEvent.click(sectionSummary("Focus & sound"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByLabelText(label)).toHaveFocus();
    expect(screen.getByLabelText(label)).toHaveValue(value);
    expect(save).not.toHaveBeenCalled();
  },
);

it("saves the selected completion sound and disables selection when muted", async () => {
  const save = vi.fn().mockResolvedValue({
    settings: { ...settings, revision: 5 },
    notifications: { ...notifications.preferences, revision: 3 },
  });
  render(
    <SettingsForm
      read={read}
      owner="sound-owner"
      settings={settings}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await openSections();
  fireEvent.change(screen.getByLabelText("Completion sound"), {
    target: { value: "bell" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(requiredAt(save.mock.calls, 0)[1].body.settings).toMatchObject({
    timerSound: "bell",
    sound: true,
  });
  fireEvent.click(screen.getByLabelText("Timer sound"));
  expect(screen.getByLabelText("Completion sound")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Preview sound" })).toBeDisabled();
});

it("offers all eight cues and reports unavailable preview without saving", async () => {
  const save = vi.fn();
  render(
    <SettingsForm
      read={read}
      owner="preview-owner"
      settings={settings}
      execute={save}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await openSections();
  const selector = screen.getByLabelText("Completion sound");
  expect(selector.querySelectorAll("option")).toHaveLength(8);
  for (const value of [
    "classic",
    "bell",
    "soft_bell",
    "double_bell",
    "singing_bowl",
    "doorbell",
    "chime",
    "digital",
  ]) {
    fireEvent.change(selector, { target: { value } });
    expect(selector).toHaveValue(value);
  }
  fireEvent.click(screen.getByRole("button", { name: "Preview sound" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Sound preview is unavailable",
  );
  expect(save).not.toHaveBeenCalled();
});

it("saves settings and notification drafts together in one command", async () => {
  const execute = vi.fn().mockResolvedValue({
    settings: { ...settings, revision: 5 },
    notifications: { ...notifications.preferences, revision: 3 },
  });
  render(
    <SettingsForm
      owner="atomic"
      settings={settings}
      read={read}
      execute={execute}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await openSections();
  const reminders = screen.getByLabelText("Scheduled task reminders");
  await waitFor(() => expect(reminders).toBeEnabled());
  fireEvent.click(reminders);
  fireEvent.change(screen.getByLabelText("Sound volume"), {
    target: { value: "60" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  expect(requiredAt(execute.mock.calls, 0)[0]).toBe("/settings/workspace");
  expect(requiredAt(execute.mock.calls, 0)[1].body).toMatchObject({
    settings: { soundVolume: 60, expectedRevision: 4 },
    notifications: { taskStart: true, expectedRevision: 2 },
  });
  expect(
    screen.queryByRole("button", { name: "Save notification preferences" }),
  ).not.toBeInTheDocument();
});

it.each(["stop", "switch account"] as const)(
  "stops the preview without saving on %s",
  async (action) => {
    const stops: ReturnType<typeof vi.fn>[] = [];
    const close = vi.fn().mockResolvedValue(undefined);
    class PreviewContext {
      currentTime = 0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = close;
      createOscillator() {
        const stop = vi.fn();
        stops.push(stop);
        return {
          connect: vi.fn(),
          disconnect: vi.fn(),
          frequency: { value: 0 },
          start: vi.fn(),
          stop,
          onended: null,
        };
      }
      createGain() {
        return {
          connect: vi.fn(),
          disconnect: vi.fn(),
          gain: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
        };
      }
    }
    vi.stubGlobal("AudioContext", PreviewContext);
    const execute = vi.fn();
    try {
      // Cached notifications keep the editor mounted unless account identity changes.
      const client = testClient();
      client.setQueryData(notificationQueryKey("other-preview"), notifications);
      const editor = (owner: string) => (
        <WorkspaceSettingsForm
          owner={owner}
          settings={settings}
          read={read}
          execute={execute}
          publishSettings={vi.fn()}
          disabled={false}
        />
      );
      const view = render(editor("stop-preview"), client);
      await openSections();
      const previewButton = await screen.findByRole("button", {
        name: "Preview sound",
      });
      await waitFor(() => expect(previewButton).toBeEnabled());
      fireEvent.change(screen.getByLabelText("Sound volume"), {
        target: { value: "60" },
      });
      fireEvent.click(previewButton);
      const stop = await screen.findByRole("button", { name: "Stop preview" });
      if (action === "stop") {
        fireEvent.click(stop);
        expect(close).not.toHaveBeenCalled();
      } else {
        view.rerender(editor("other-preview"));
        await openSections();
        expect(close).toHaveBeenCalledOnce();
        expect(screen.getByLabelText("Sound volume")).toHaveValue("75");
      }
      expect(stops.length).toBeGreaterThan(0);
      expect(stops.every((stop) => stop.mock.calls.length === 2)).toBe(true);
      expect(
        screen.getByRole("button", { name: "Preview sound" }),
      ).toBeVisible();
      expect(execute).not.toHaveBeenCalled();
      view.unmount();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

it("reloads revoked devices on return without replacing unsaved preferences", async () => {
  const device = {
    id: "remote-device",
    deviceName: "Firefox · Linux",
    endpointHash: "remote",
    currentDevice: false,
    createdAt: "2026-11-03T00:00:00Z",
  };
  const read = vi
    .fn()
    .mockResolvedValue({ ...notifications, subscriptions: [device] });
  render(
    <SettingsForm
      owner="returning"
      settings={settings}
      read={read}
      execute={vi.fn()}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  await openSections();
  await screen.findByText("Firefox · Linux");
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByLabelText("Scheduled task reminders"));
  read.mockResolvedValue(notifications);
  fireEvent(window, new Event("focus"));
  await waitFor(() =>
    expect(screen.queryByText("Firefox · Linux")).not.toBeInTheDocument(),
  );
  expect(screen.getByLabelText("Appearance")).toHaveValue("dark");
  expect(screen.getByLabelText("Scheduled task reminders")).toBeChecked();
});

it("searches timezones, selects by keyboard, and uses the device timezone", async () => {
  render(
    <SettingsForm
      read={read}
      owner="timezone-picker"
      settings={settings}
      execute={vi.fn()}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  const input = await screen.findByRole("combobox", { name: "Timezone" });
  fireEvent.focus(input);
  expect(
    screen.getByRole("option", { name: "Asia/Ho_Chi_Minh" }),
  ).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "ho chi" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(input).toHaveValue("Asia/Ho_Chi_Minh");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Use device timezone" }));
  expect(input).toHaveValue(
    canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "not a timezone" } });
  expect(
    within(screen.getByRole("listbox")).queryByRole("option"),
  ).not.toBeInTheDocument();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue(
    canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone),
  );
});
it.each([
  "Reapply draft to latest settings",
  "Discard draft and reload settings",
])("marks only %s busy until both recovery reads finish", async (label) => {
  let finish!: (value: unknown) => void;
  const delayed = new Promise((r) => {
    finish = r;
  });
  const localRead = vi.fn(async (path: string) =>
    path === "/settings" ? delayed : notifications,
  );
  render(
    <SettingsForm
      read={localRead as any}
      owner={`recovery-${label}`}
      settings={settings}
      execute={vi
        .fn()
        .mockRejectedValue(
          new ApiError(409, "Changed elsewhere", "revision_conflict"),
        )}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  const save = await screen.findByRole("button", { name: "Save changes" });
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(save);
  const selected = await screen.findByRole("button", { name: label });
  const other = screen.getByRole("button", {
    name: label.startsWith("Reapply")
      ? "Discard draft and reload settings"
      : "Reapply draft to latest settings",
  });
  fireEvent.click(selected);
  expect(selected).toHaveAttribute("aria-busy", "true");
  expect(other).toHaveAttribute("aria-busy", "false");
  finish({ ...settings, revision: 6 });
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: label }),
    ).not.toBeInTheDocument(),
  );
});

it("disables unchanged saves, preserves disclosure edits, and resets on remount", async () => {
  const execute = vi.fn();
  const props = {
    owner: "settings-navigation",
    settings,
    read,
    execute,
    publishSettings: vi.fn(),
    disabled: false,
  };
  const view = render(<SettingsForm {...props} />);
  const appearance = await screen.findByLabelText("Appearance");
  await waitFor(() => expect(appearance).toBeEnabled());
  const save = screen.getByRole("button", { name: "Save changes" });
  const focus = sectionSummary("Focus & sound");
  const reminders = sectionSummary("Notifications");
  expect(focus.parentElement).not.toHaveAttribute("open");
  expect(reminders.parentElement).not.toHaveAttribute("open");
  expect(save).toBeDisabled();
  fireEvent.change(appearance, { target: { value: "dark" } });
  expect(save).toBeEnabled();
  fireEvent.change(appearance, { target: { value: "light" } });
  expect(save).toBeDisabled();
  await openSections();
  const volume = screen.getByRole("slider", { name: "Sound volume" });
  for (const value of [0, 100, 75]) {
    fireEvent.change(volume, { target: { value: String(value) } });
    expect(volume).toHaveAttribute("aria-valuetext", `${value}%`);
    expect(screen.getByText(`${value}%`)).toBeVisible();
  }
  expect(save).toBeDisabled();
  fireEvent.change(volume, { target: { value: "58" } });
  fireEvent.click(focus);
  await waitFor(() => expect(focus.parentElement).not.toHaveAttribute("open"));
  fireEvent.click(focus);
  await waitFor(() => expect(focus.parentElement).toHaveAttribute("open"));
  expect(volume).toHaveValue("58");
  fireEvent.click(screen.getByLabelText("Scheduled task reminders"));
  expect(save).toBeEnabled();
  expect(screen.queryByText("About delivery")).not.toBeInTheDocument();
  view.unmount();
  render(<SettingsForm {...props} />);
  await openSections();
  expect(screen.getByRole("slider", { name: "Sound volume" })).toHaveValue(
    "75",
  );
  expect(screen.getByLabelText("Scheduled task reminders")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(execute).not.toHaveBeenCalled();
});

it.each([
  { settingsClean: true, notificationsClean: true },
  { settingsClean: true, notificationsClean: false },
  { settingsClean: false, notificationsClean: true },
])(
  "rebases only clean groups after a remote update ($settingsClean, $notificationsClean)",
  async ({ settingsClean, notificationsClean }) => {
    const remoteSettings = { ...settings, focusMinutes: 35, revision: 5 };
    const remoteNotifications = {
      ...notifications,
      subscriptions: [
        {
          id: "remote",
          createdAt: "2026-11-03T00:00:00Z",
          deviceName: "Device after refetch",
          endpointHash: "other",
          currentDevice: false,
        },
      ],
      preferences: {
        ...notifications.preferences,
        leadMinutes: 10,
        revision: 3,
      },
    };
    const localRead = vi.fn().mockResolvedValue(notifications);
    const execute = vi.fn().mockResolvedValue({
      settings: { ...remoteSettings, revision: 6 },
      notifications: { ...remoteNotifications.preferences, revision: 4 },
    });
    const props = {
      owner: "rebase-clean-groups",
      settings,
      read: localRead,
      execute,
      publishSettings: vi.fn(),
      disabled: false,
    };
    const view = render(<SettingsForm {...props} />);
    await openSections();
    const appearance = screen.getByLabelText("Appearance");
    const focus = screen.getByLabelText("Focus minutes");
    const lead = screen.getByLabelText("Reminder lead minutes");
    const reminder = screen.getByLabelText("Scheduled task reminders");
    const volume = screen.getByRole("slider", { name: "Sound volume" });
    const save = screen.getByRole("button", { name: "Save changes" });
    fireEvent.change(appearance, { target: { value: "dark" } });
    fireEvent.click(reminder);
    localRead.mockResolvedValue(remoteNotifications);
    view.rerender(<SettingsForm {...props} settings={remoteSettings} />);
    await act(async () => {
      fireEvent(window, new Event("focus"));
    });

    await screen.findByText("Device after refetch");
    // Remote updates must not overwrite either dirty group.
    expect(appearance).toHaveValue("dark");
    expect(focus).toHaveValue(25);
    expect(reminder).toBeChecked();
    expect(lead).toHaveValue(5);

    if (settingsClean) {
      fireEvent.change(appearance, { target: { value: "light" } });
      fireEvent.change(focus, { target: { value: "35" } });
    }
    if (notificationsClean) {
      fireEvent.click(reminder);
      fireEvent.change(lead, { target: { value: "10" } });
    }
    if (settingsClean && notificationsClean) expect(save).toBeDisabled();
    else expect(save).toBeEnabled();

    // A new edit must inherit the adopted revision, without another refetch.
    fireEvent.change(volume, { target: { value: "58" } });
    fireEvent.change(lead, { target: { value: "20" } });
    fireEvent.click(save);
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(requiredAt(execute.mock.calls, 0)[1].body).toMatchObject({
      settings: { expectedRevision: settingsClean ? 5 : 4, soundVolume: 58 },
      notifications: {
        expectedRevision: notificationsClean ? 3 : 2,
        leadMinutes: 20,
      },
    });
    await screen.findByText("Changes saved.");
  },
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const savedWorkspace = {
  settings: { ...settings, appearance: "dark" as const, revision: 5 },
  notifications: { ...notifications.preferences, taskStart: true, revision: 3 },
};
async function submitEdits() {
  await openSections();
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByLabelText("Scheduled task reminders"));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
}
it.each(["before", "after"] as const)(
  "reopens %s a save settles without resending or losing canonical values",
  async (timing) => {
    const pending = deferred<typeof savedWorkspace>();
    const execute = vi.fn().mockReturnValue(pending.promise);
    function Workspace({ visible }: { visible: boolean }) {
      const [canonical, setCanonical] = useState<Settings>(settings);
      return visible ? (
        <WorkspaceSettingsForm
          owner="navigate"
          settings={canonical}
          read={read}
          execute={execute}
          disabled={false}
          publishSettings={(_, data) => setCanonical(data)}
        />
      ) : null;
    }
    const view = render(<Workspace visible />);
    await submitEdits();
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    view.rerender(<Workspace visible={false} />);
    if (timing === "before") {
      view.rerender(<Workspace visible />);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Save changes" }),
        ).toHaveAttribute("aria-busy", "true"),
      );
      expect(screen.getByLabelText("Appearance")).toBeDisabled();
      expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
    }
    await act(async () => pending.resolve(savedWorkspace));
    view.rerender(<Workspace visible />);
    await waitFor(() =>
      expect(screen.getByLabelText("Appearance")).toBeEnabled(),
    );
    expect(screen.getByLabelText("Appearance")).toHaveValue("dark");
    expect(screen.getByLabelText("Scheduled task reminders")).toBeChecked();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Changes saved.")).toBeNull();
  },
);

it.each(["success", "conflict", "rejected", "ambiguous"] as const)(
  "retains %s when a remounted editor is waiting for its initial notifications",
  async (outcome) => {
    const pending = deferred<typeof savedWorkspace>();
    const loading = deferred<typeof notifications>();
    const localRead = vi
      .fn()
      .mockResolvedValueOnce(notifications)
      .mockReturnValue(loading.promise);
    const execute = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue(savedWorkspace);
    const canonical = vi.fn();
    const props = {
      owner: "cold-return",
      settings,
      read: localRead,
      execute,
      publishSettings: canonical,
      disabled: false,
    };
    const client = testClient();
    const view = render(<SettingsForm {...props} />, client);
    await submitEdits();
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    view.rerender(<div />);
    client.removeQueries({ queryKey: notificationQueryKey(props.owner) });
    view.rerender(<SettingsForm {...props} />);
    await waitFor(() => expect(localRead).toHaveBeenCalledTimes(2));
    expect(screen.queryByLabelText("Appearance")).toBeNull();
    await act(async () => {
      if (outcome === "success") pending.resolve(savedWorkspace);
      else if (outcome === "conflict")
        pending.reject(new ApiError(409, "Changed", "revision_conflict"));
      else if (outcome === "rejected")
        pending.reject(new ApiError(422, "Invalid settings"));
      else pending.reject(new TypeError("lost response"));
    });
    if (outcome === "success") {
      expect(canonical).toHaveBeenCalledWith(
        props.owner,
        savedWorkspace.settings,
      );
      view.rerender(
        <SettingsForm {...props} settings={savedWorkspace.settings} />,
      );
    }
    await act(async () => loading.resolve(notifications));
    await screen.findByLabelText("Appearance");
    expect(screen.getByLabelText("Appearance")).toHaveValue("dark");
    expect(screen.getByLabelText("Scheduled task reminders")).toBeChecked();
    expect(execute).toHaveBeenCalledTimes(1);
    if (outcome === "success") {
      expect(
        screen.getByRole("button", { name: "Save changes" }),
      ).toBeDisabled();
      expect(screen.getByLabelText("Appearance")).toBeEnabled();
    } else if (outcome === "ambiguous") {
      fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      expect(requiredAt(execute.mock.calls, 1)).toEqual(
        requiredAt(execute.mock.calls, 0),
      );
    } else if (outcome === "conflict") {
      expect(
        screen.getByRole("button", {
          name: "Reapply draft to latest settings",
        }),
      ).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid settings");
      fireEvent.change(screen.getByLabelText("Appearance"), {
        target: { value: "light" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      expect(requiredAt(execute.mock.calls, 1)[1].key).not.toBe(
        requiredAt(execute.mock.calls, 0)[1].key,
      );
      expect(
        requiredAt(execute.mock.calls, 1)[1].body.notifications.taskStart,
      ).toBe(true);
    }
  },
);

it("retries a legacy submission without adding missing optional sound fields to its wire body", async () => {
  const {
    revision,
    timerSound: _sound,
    soundVolume: _volume,
    ...oldSettings
  } = settings;
  const { revision: notificationRevision, ...preferences } =
    notifications.preferences;
  const options = {
    method: "PATCH",
    key: "legacy-settings-save-key",
    body: {
      settings: {
        ...oldSettings,
        appearance: "dark",
        expectedRevision: revision,
      },
      notifications: { ...preferences, expectedRevision: notificationRevision },
    },
  };
  sessionStorage.setItem(
    "focus:command:legacy:workspace-settings",
    JSON.stringify({ path: "/settings/workspace", options }),
  );
  const execute = vi.fn().mockResolvedValue(savedWorkspace);
  render(
    <SettingsForm
      owner="legacy"
      settings={settings}
      read={read}
      execute={execute}
      disabled={false}
      publishSettings={vi.fn()}
    />,
  );
  const retry = await screen.findByRole("button", { name: "Retry save" });
  expect(screen.getByLabelText("Appearance")).toHaveValue("dark");
  expect(screen.getByLabelText("Completion sound")).toHaveValue("classic");
  expect(screen.getByLabelText("Sound volume")).toHaveValue("75");
  fireEvent.click(retry);
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  expect(requiredAt(execute.mock.calls, 0)[1]).toMatchObject({
    key: options.key,
    method: options.method,
  });
  expect(JSON.stringify(requiredAt(execute.mock.calls, 0)[1].body)).toBe(
    JSON.stringify(options.body),
  );
});

it("keeps newer canonical values through an older receipt and a failed device refresh", async () => {
  const pending = deferred<typeof savedWorkspace>();
  const execute = vi.fn().mockReturnValue(pending.promise);
  const localRead = vi.fn().mockResolvedValue(notifications);
  const props = {
    owner: "late-receipt",
    settings,
    read: localRead,
    execute,
    publishSettings: vi.fn(),
    disabled: false,
  };
  const remoteSettings = { ...settings, focusMinutes: 73, revision: 12 };
  const device = {
    id: "a5e4f284-0c45-4590-9e66-f3458cd35f90",
    deviceName: "Remote browser",
    endpointHash: "other",
    currentDevice: false,
    createdAt: "2026-11-03T00:00:00Z",
  };
  const remote = {
    ...notifications,
    preferences: { ...notifications.preferences, deadline: true, revision: 11 },
    subscriptions: [device],
  };
  const view = render(<SettingsForm {...props} />);
  await submitEdits();
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  localRead.mockResolvedValue(remote);
  view.rerender(<SettingsForm {...props} settings={remoteSettings} />);
  fireEvent(window, new Event("focus"));
  await screen.findByText("Remote browser");
  await act(async () => pending.resolve(savedWorkspace));
  await waitFor(() =>
    expect(screen.getByLabelText("Appearance")).toBeEnabled(),
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(screen.getByLabelText("Appearance")).toHaveValue("light");
  expect(screen.getByLabelText("Focus minutes")).toHaveValue(73);
  expect(screen.getByLabelText("Task deadline reminders")).toBeChecked();
  expect(screen.getByLabelText("Scheduled task reminders")).not.toBeChecked();

  const refresh = deferred<typeof notifications>();
  localRead.mockReturnValueOnce(refresh.promise);
  fireEvent(window, new Event("focus"));
  const revoke = screen.getByRole("button", {
    name: /Revoke notifications for Remote browser/,
  });
  await waitFor(() => expect(revoke).toBeDisabled());
  await act(async () => refresh.reject(new Error("Could not refresh devices")));
  await screen.findByRole("button", { name: "Retry loading settings" });
  expect(revoke).toBeDisabled();
  expect(screen.getByLabelText("Task deadline reminders")).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  localRead.mockResolvedValue(notifications);
  fireEvent.click(
    screen.getByRole("button", { name: "Retry loading settings" }),
  );
  await waitFor(() => expect(screen.queryByText("Remote browser")).toBeNull());
  expect(screen.getByLabelText("Task deadline reminders")).toBeChecked();
  expect(execute).toHaveBeenCalledTimes(1);
});

it("can resolve both historical uncertain commands without starting a second device action", async () => {
  const owner = "paired-recovery";
  const { revision, ...general } = settings;
  const { revision: notificationRevision, ...preferences } =
    notifications.preferences;
  const body = {
    settings: { ...general, expectedRevision: revision },
    notifications: { ...preferences, expectedRevision: notificationRevision },
  };
  const path =
    "/notifications/subscriptions/a5e4f284-0c45-4590-9e66-f3458cd35f90";
  sessionStorage.setItem(
    `focus:command:${owner}:workspace-settings`,
    JSON.stringify({
      path: "/settings/workspace",
      options: {
        method: "PATCH",
        key: "original-workspace-settings-key",
        body,
      },
    }),
  );
  sessionStorage.setItem(
    `focus:command:${owner}:notification-devices`,
    JSON.stringify({
      path,
      options: {
        method: "DELETE",
        key: "original-device-change-key",
        body: {},
      },
    }),
  );
  const execute = vi
    .fn()
    .mockResolvedValueOnce(savedWorkspace)
    .mockResolvedValueOnce({ ok: true });
  render(
    <SettingsForm
      owner={owner}
      settings={settings}
      read={read}
      execute={execute}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  expect(requiredAt(execute.mock.calls, 0)[1].key).toBe(
    "original-workspace-settings-key",
  );
  fireEvent.click(sectionSummary("Notifications"));
  const retryDevice = await screen.findByRole("button", {
    name: "Retry unconfirmed device change",
  });
  await waitFor(() => expect(retryDevice).toBeEnabled());
  fireEvent.click(retryDevice);
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)[1].key).toBe(
    "original-device-change-key",
  );
});

it("rebases an explicitly reapplied submission onto revisions that advanced during recovery reads", async () => {
  const pendingSettings = deferred<Settings>();
  const localRead = vi.fn((path: string) =>
    path === "/settings"
      ? pendingSettings.promise
      : Promise.resolve(notifications),
  );
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(409, "Changed", "revision_conflict"))
    .mockResolvedValue(savedWorkspace);
  const owner = "delayed-recovery";
  const props = {
    owner,
    settings,
    read: localRead as ComponentProps<typeof SettingsForm>["read"],
    execute,
    publishSettings: vi.fn(),
    disabled: false,
  };
  const client = testClient();
  const view = render(<SettingsForm {...props} />, client);
  await submitEdits();
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Reapply draft to latest settings",
    }),
  );
  await waitFor(() =>
    expect(
      localRead.mock.calls.filter(([p]) => p === "/notifications"),
    ).toHaveLength(2),
  );
  view.rerender(
    <SettingsForm {...props} settings={{ ...settings, revision: 12 }} />,
  );
  await act(async () => {
    client.setQueryData(notificationQueryKey(owner), {
      ...notifications,
      preferences: { ...notifications.preferences, revision: 10 },
    });
    pendingSettings.resolve({ ...settings, revision: 6 });
  });
  const save = screen.getByRole("button", { name: "Save changes" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)[1].body).toMatchObject({
    settings: { expectedRevision: 12, appearance: "dark" },
    notifications: { expectedRevision: 10, taskStart: true },
  });
  expect(requiredAt(execute.mock.calls, 1)[1].key).not.toBe(
    requiredAt(execute.mock.calls, 0)[1].key,
  );
});

it.each([
  [
    "invalid device payload",
    JSON.stringify({
      schemaVersion: 1,
      status: "unresolved",
      command: {
        owner: "device-recovery",
        operation: "notification-devices",
        path: "/notifications/subscriptions",
        method: "POST",
        key: "original-device-change-key",
        body: {},
      },
    }),
  ],
  ["unreadable JSON", "{"],
])(
  "explains a blocked save and preserves edits until explicit device recovery (%s)",
  async (_, raw) => {
    const owner = "device-recovery";
    const storage = `focus:command:${owner}:notification-devices`;
    sessionStorage.setItem(storage, raw);
    const execute = vi.fn().mockResolvedValue(savedWorkspace);
    render(
      <SettingsForm
        owner={owner}
        settings={settings}
        read={read}
        execute={execute}
        publishSettings={vi.fn()}
        disabled={false}
      />,
    );
    const appearance = await screen.findByLabelText("Appearance");
    fireEvent.change(appearance, { target: { value: "dark" } });
    const save = screen.getByRole("button", { name: "Save changes" });
    expect(sectionSummary("Notifications").parentElement).not.toHaveAttribute(
      "open",
    );
    expect(save).toBeDisabled();
    expect(
      screen.getByText(/check your devices before discarding/i),
    ).toBeVisible();
    fireEvent.click(save);
    expect(execute).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(storage)).toBe(raw);
    fireEvent.click(
      screen.getByRole("button", { name: "Review notification devices" }),
    );
    await waitFor(() =>
      expect(sectionSummary("Notifications").parentElement).toHaveAttribute(
        "open",
      ),
    );
    expect(sectionSummary("Notifications")).toHaveFocus();
    fireEvent.click(
      screen.getByRole("button", { name: "Discard saved device change" }),
    );
    await waitFor(() => expect(save).toBeEnabled());
    expect(appearance).toHaveValue("dark");
    expect(sessionStorage.getItem(storage)).toBeNull();
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(save);
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    expect(execute).toHaveBeenCalledWith(
      "/settings/workspace",
      expect.objectContaining({
        method: "PATCH",
        body: expect.objectContaining({
          settings: expect.objectContaining({ appearance: "dark" }),
        }),
      }),
    );
  },
);

it("rechecks device recovery when a record changes between render and submit", async () => {
  const owner = "concurrent-recovery";
  const execute = vi.fn().mockResolvedValue(savedWorkspace);
  render(
    <SettingsForm
      owner={owner}
      settings={settings}
      read={read}
      execute={execute}
      publishSettings={vi.fn()}
      disabled={false}
    />,
  );
  fireEvent.change(await screen.findByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save).toBeEnabled();
  act(() => {
    sessionStore.setItem(`focus:command:${owner}:notification-devices`, "{");
    fireEvent.submit(save.closest("form")!);
  });
  expect(save).toBeDisabled();
  expect(
    sessionStore.getItem(`focus:command:${owner}:workspace-settings`),
  ).toBeNull();
  expect(execute).not.toHaveBeenCalled();
});
