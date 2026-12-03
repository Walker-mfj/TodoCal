import { it, expect, vi } from "vitest";
import {
  render as renderWithProvider,
  act,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { canonicalTimezone } from "../../../../shared/utils/timezone";
import { SettingsForm } from "./index";
import { ToastProvider } from "../../../../shared/components/Toast";

function render(ui: Parameters<typeof renderWithProvider>[0]) {
  return renderWithProvider(ui, { wrapper: ToastProvider });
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
it("replaces the persisted draft with the server response", async () => {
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
  expect(execute.mock.calls[0][1].body.settings.timezone).toBe("Asia/Saigon");
  await waitFor(() =>
    expect(
      JSON.parse(
        sessionStorage.getItem(
          "focus:form:canonical-response:workspace-settings",
        )!,
      ),
    ).toEqual(saved),
  );
});
it("persists Light/Dark with the account revision", async () => {
  const save = vi.fn().mockResolvedValue({
    settings: { ...settings, appearance: "dark", revision: 5 },
    notifications: { ...notifications.preferences, revision: 3 },
  });
  render(
    <SettingsForm
      read={read}
      owner="owner"
      settings={settings}
      execute={save}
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
  expect(save.mock.calls[0][0]).toBe("/settings/workspace");
  expect(save.mock.calls[0][1].body.settings).toMatchObject({
    appearance: "dark",
    expectedRevision: 4,
  });
  const toast = await screen.findByText("Changes saved.");
  expect(toast.closest('section[aria-label="Notifications"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
  expect(screen.queryByText("Changes saved.")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(save).toHaveBeenCalledTimes(1);
});
it("recovers a conflict without silently replacing the draft", async () => {
  const { ApiError } = await import("../../../../shared/api/apiClient");
  const save = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(409, "Changed elsewhere"))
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
  expect(save.mock.calls[1][1].body.settings).toMatchObject({
    appearance: "dark",
    expectedRevision: 5,
  });
});
it("restores settings draft and exact uncertain command for the original account", async () => {
  const { ApiError } = await import("../../../../shared/api/apiClient");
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
  expect(save.mock.calls[1][1]).toEqual(save.mock.calls[0][1]);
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
      disabled={false}
    />,
  );
  await openSections();
  fireEvent.change(screen.getByLabelText("Completion sound"), {
    target: { value: "bell" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][1].body.settings).toMatchObject({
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
  expect(execute.mock.calls[0][0]).toBe("/settings/workspace");
  expect(execute.mock.calls[0][1].body).toMatchObject({
    settings: { soundVolume: 60, expectedRevision: 4 },
    notifications: { taskStart: true, expectedRevision: 2 },
  });
  expect(
    screen.queryByRole("button", { name: "Save notification preferences" }),
  ).not.toBeInTheDocument();
});

it("previews without saving and stops playback explicitly", async () => {
  const stops: ReturnType<typeof vi.fn>[] = [];
  class PreviewContext {
    currentTime = 0;
    destination = {};
    resume = vi.fn().mockResolvedValue(undefined);
    close = vi.fn().mockResolvedValue(undefined);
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
    const view = render(
      <SettingsForm
        owner="stop-preview"
        settings={settings}
        read={read}
        execute={execute}
        disabled={false}
      />,
    );
    await openSections();
    const previewButton = await screen.findByRole("button", {
      name: "Preview sound",
    });
    await waitFor(() => expect(previewButton).toBeEnabled());
    fireEvent.click(previewButton);
    fireEvent.click(
      await screen.findByRole("button", { name: "Stop preview" }),
    );
    expect(stops.length).toBeGreaterThan(0);
    expect(stops.every((stop) => stop.mock.calls.length === 2)).toBe(true);
    expect(screen.getByRole("button", { name: "Preview sound" })).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
    view.unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});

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
  const { ApiError } = await import("../../../../shared/api/apiClient");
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
        .mockRejectedValue(new ApiError(409, "Changed elsewhere"))}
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
    expect(execute.mock.calls[0][1].body).toMatchObject({
      settings: { expectedRevision: settingsClean ? 5 : 4, soundVolume: 58 },
      notifications: {
        expectedRevision: notificationsClean ? 3 : 2,
        leadMinutes: 20,
      },
    });
    await screen.findByText("Changes saved.");
  },
);

it("reopens an in-flight save and applies its canonical response", async () => {
  const saved = {
    settings: { ...settings, appearance: "dark" as const, revision: 5 },
    notifications: {
      ...notifications.preferences,
      taskStart: true,
      revision: 3,
    },
  };
  let finish!: (value: typeof saved) => void;
  const delayed = new Promise<typeof saved>((resolve) => {
    finish = resolve;
  });
  const execute = vi.fn().mockReturnValue(delayed);
  const props = {
    owner: "reopen-in-flight",
    settings,
    read,
    execute,
    disabled: false,
  };
  const first = render(<SettingsForm {...props} />);
  await openSections();
  fireEvent.change(screen.getByLabelText("Appearance"), {
    target: { value: "dark" },
  });
  fireEvent.click(screen.getByLabelText("Scheduled task reminders"));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  first.unmount();
  render(<SettingsForm {...props} />);
  const save = await screen.findByRole("button", { name: "Save changes" });
  expect(save).toHaveAttribute("aria-busy", "true");
  expect(save).toBeDisabled();
  expect(screen.getByLabelText("Appearance")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull();
  await act(async () => {
    finish(saved);
    await delayed;
  });
  await screen.findByText("Changes saved.");
  await openSections();
  expect(screen.getByLabelText("Appearance")).toHaveValue("dark");
  expect(screen.getByLabelText("Scheduled task reminders")).toBeChecked();
  expect(save).toBeDisabled();
  expect(save).toHaveAttribute("aria-busy", "false");
  expect(execute).toHaveBeenCalledTimes(1);
});
