import { requiredAt } from "../../../../../tests/requiredAt";
import { sessionStore } from "../../../../shared/utils/sessionStorage";
import { cloneElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "../../../../shared/api/apiClient";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { NotificationSettings } from "./index";
import { SessionProvider, useSession } from "../../../auth";
import {
  notificationQueryKey,
  useNotificationQuery,
} from "../../hooks/useNotificationQuery";
import { ToastProvider } from "../../../../shared/components/Toast";
import {
  currentBrowserPushHash,
  subscribeBrowserPush,
} from "../../utils/browserPush";
vi.mock("../../utils/browserPush", () => ({
  currentBrowserPushHash: vi.fn(),
  subscribeBrowserPush: vi.fn(),
  supportsBrowserPush: () => true,
}));
beforeEach(() => {
  sessionStore.clearOwner("a");
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());
const preferences = {
  taskStart: false,
  deadline: false,
  focusComplete: false,
  breakComplete: false,
  leadMinutes: 5,
  quietStart: "",
  quietEnd: "",
  revision: 1,
};
const device = {
  id: "c1ed69eb-8834-493f-829a-806ba4af1590",
  deviceName: "Chrome · macOS",
  endpointHash: "local",
  currentDevice: true,
  createdAt: "2026-11-03T00:00:00Z",
};
function setup(
  hash: string | null = "local",
  subscriptions = [device],
  deviceActionsDisabled = false,
) {
  vi.mocked(currentBrowserPushHash).mockResolvedValue(hash);
  const execute = vi.fn().mockResolvedValue({});
  const state = { publicKey: "key", preferences, subscriptions };
  const reload = vi.fn().mockResolvedValue(state);
  const setDraft = vi.fn();
  const client = new QueryClient();
  const onPendingChange = vi.fn();
  const editor = (
    <NotificationSettings
      readWorkspaceAdmission={() => "available"}
      owner="a"
      state={state}
      draft={preferences}
      setDraft={setDraft}
      execute={execute}
      reload={reload}
      disabled={false}
      deviceActionsDisabled={deviceActionsDisabled}
      onPendingChange={onPendingChange}
    />
  );
  const view = render(editor, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    ),
  });
  return {
    execute,
    reload,
    setDraft,
    onPendingChange,
    leave: () => view.rerender(<></>),
    reopen: () => view.rerender(editor),
    replaceSubscriptions: (items: typeof subscriptions) =>
      view.rerender(
        cloneElement(editor, { state: { ...state, subscriptions: items } }),
      ),
  };
}
it("shows verified enabled device with Revoke and never offers redundant Enable", async () => {
  const { execute, reload } = setup();
  expect(
    await screen.findByText("Notifications enabled on this device"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Enable on this device" }),
  ).not.toBeInTheDocument();
  expect(subscribeBrowserPush).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Revoke notifications for Chrome · macOS",
    }),
  );
  await waitFor(() =>
    expect(execute).toHaveBeenCalledWith(
      `/notifications/subscriptions/${device.id}`,
      expect.objectContaining({ method: "DELETE", owner: "a" }),
    ),
  );
  const toast = await screen.findByText("Device notifications revoked.");
  expect(reload).not.toHaveBeenCalled();
  expect(toast.closest('section[aria-label="Notifications"]')).not.toBeNull();
});
it.each([null, "other-endpoint"])(
  "does not claim enabled for missing or mismatched local subscription (%s)",
  async (hash) => {
    setup(hash);
    expect(
      await screen.findByRole("button", { name: "Enable on this device" }),
    ).toBeVisible();
    expect(
      screen.queryByText("Notifications enabled on this device"),
    ).not.toBeInTheDocument();
  },
);
it("keeps reminder editing controlled by the unified form without its own save", async () => {
  const { setDraft, execute } = setup();
  await screen.findByText("Notifications enabled on this device");
  fireEvent.click(screen.getByLabelText("Scheduled task reminders"));
  expect(setDraft).toHaveBeenCalledWith({ ...preferences, taskStart: true });
  expect(execute).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: /Save/ }),
  ).not.toBeInTheDocument();
});
it("disables device actions while a revoke is pending", async () => {
  const { execute } = setup();
  await screen.findByText("Notifications enabled on this device");
  execute.mockImplementation(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole("button", { name: /Revoke notifications/ }));
  expect(
    screen.getByRole("button", { name: /Revoke notifications/ }),
  ).toBeDisabled();
});
it("shows refresh-device pending independently until reload resolves", async () => {
  const { execute, reload } = setup();
  execute.mockRejectedValueOnce(
    new ApiError(409, "This key was already used", "idempotency_conflict"),
  );
  await screen.findByText("Notifications enabled on this device");
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Revoke notifications for Chrome · macOS",
    }),
  );
  const refresh = await screen.findByRole("button", {
    name: "Refresh devices",
  });
  let finish!: () => void;
  reload.mockImplementationOnce(
    () =>
      new Promise((r) => {
        finish = () =>
          r({ publicKey: "key", preferences, subscriptions: [device] });
      }),
  );
  fireEvent.click(refresh);
  expect(refresh).toHaveAttribute("aria-busy", "true");
  finish();
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Refresh devices" }),
    ).not.toBeInTheDocument(),
  );
});

const enrollment = {
  endpoint: "https://fcm.googleapis.com/device",
  deviceName: "Test browser",
  keys: { p256dh: "key", auth: "auth" },
};
const retryLabel = "Retry unconfirmed device change";

it("observes a sent enrollment after remount and retries its exact request without preparing again", async () => {
  vi.mocked(subscribeBrowserPush).mockResolvedValue(enrollment);
  const { execute, leave, reopen, onPendingChange } = setup(null, []);
  let reject!: (reason: TypeError) => void;
  execute.mockImplementationOnce(
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Enable on this device" }),
  );
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  const first = requiredAt(execute.mock.calls, 0);
  expect(first).toEqual([
    "/notifications/subscriptions",
    expect.objectContaining({
      method: "POST",
      body: enrollment,
      key: expect.any(String),
      owner: "a",
    }),
  ]);
  leave();
  reopen();
  expect(
    await screen.findByRole("button", { name: "Enable on this device" }),
  ).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: retryLabel }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Scheduled task reminders")).toBeDisabled();
  await act(async () => reject(new TypeError("Connection lost")));
  expect(await screen.findByRole("button", { name: retryLabel })).toBeEnabled();
  leave();
  reopen();
  fireEvent.click(await screen.findByRole("button", { name: retryLabel }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)).toEqual(first);
  expect(subscribeBrowserPush).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(onPendingChange).toHaveBeenLastCalledWith(false));
  expect(screen.getByLabelText("Scheduled task reminders")).toBeEnabled();
});

it("observes revoke settlement after navigation without exposing a duplicate retry", async () => {
  const { execute, leave, reopen } = setup();
  let finish!: () => void;
  execute.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await screen.findByText("Notifications enabled on this device");
  fireEvent.click(screen.getByRole("button", { name: /Revoke notifications/ }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  leave();
  reopen();
  await screen.findByText("Notifications enabled on this device");
  const revoke = screen.getByRole("button", { name: /Revoke notifications/ });
  expect(revoke).toHaveAttribute("aria-busy", "true");
  expect(
    screen.queryByRole("button", { name: retryLabel }),
  ).not.toBeInTheDocument();
  await act(async () => finish());
  await waitFor(() => expect(revoke).toBeEnabled());
  expect(execute).toHaveBeenCalledTimes(1);
});

it("requires explicit discard of an invalid saved device request before enrollment", async () => {
  sessionStore.setItem(
    "focus:command:a:notification-devices",
    JSON.stringify({
      path: "/notifications/subscriptions/../settings",
      options: { method: "DELETE", body: {}, key: "a-legacy-device-key" },
    }),
  );
  const { execute } = setup(null, []);
  const enable = await screen.findByRole("button", {
    name: "Enable on this device",
  });
  expect(enable).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: retryLabel }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Discard saved device change" }),
  );
  await waitFor(() => expect(enable).toBeEnabled());
  expect(execute).not.toHaveBeenCalled();
  expect(subscribeBrowserPush).not.toHaveBeenCalled();
});

it("invalidates the absent device list after a same-account renewal replays the revoke", async () => {
  vi.mocked(currentBrowserPushHash).mockResolvedValue("local");
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(["a", "calendar"], { days: [] });
  let subscriptions = [device];
  let token = "original";
  let finish!: () => void;
  const writes: RequestInit[] = [];
  const loadDevices = vi.fn(() => ({
    publicKey: "key",
    preferences,
    subscriptions,
  }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = url instanceof Request ? url.url : String(url);
    if (path.endsWith("/auth/me")) {
      return Response.json({
        user: { id: "a", email: "a@example.com" },
        csrfToken: token,
        settings: { appearance: "light", timezone: "UTC", revision: 1 },
      });
    }
    if (path.endsWith("/notifications")) {
      return Response.json(loadDevices(), { headers: { "X-Account-ID": "a" } });
    }
    if (
      path.endsWith(`/notifications/subscriptions/${device.id}`) &&
      init?.method === "DELETE"
    ) {
      writes.push(init);
      if (writes.length === 1) {
        token = "renewed";
        return Response.json(
          { error: { code: "csrf", message: "Stale token" } },
          { status: 403 },
        );
      }
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      subscriptions = [];
      return Response.json({ ok: true }, { headers: { "X-Account-ID": "a" } });
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  function ConnectedDevices() {
    const { read, execute } = useSession();
    const { state, reload } = useNotificationQuery("a", read);
    return (
      state && (
        <NotificationSettings
          readWorkspaceAdmission={() => "available"}
          owner="a"
          state={state}
          draft={preferences}
          setDraft={vi.fn()}
          execute={execute}
          reload={reload}
          disabled={false}
          onPendingChange={vi.fn()}
        />
      )
    );
  }
  function Editor() {
    const { session } = useSession();
    return session ? <ConnectedDevices /> : null;
  }
  const view = render(<Editor />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <SessionProvider>
          <ToastProvider>{children}</ToastProvider>
        </SessionProvider>
      </QueryClientProvider>
    ),
  });
  await screen.findByText("Notifications enabled on this device");
  fireEvent.click(screen.getByRole("button", { name: /Revoke notifications/ }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(requiredAt(writes, 1).body).toBe(requiredAt(writes, 0).body);
  const original = new Headers(requiredAt(writes, 0).headers);
  const renewed = new Headers(requiredAt(writes, 1).headers);
  expect(original.get("Idempotency-Key")).toBeTruthy();
  expect(renewed.get("Idempotency-Key")).toBe(original.get("Idempotency-Key"));
  expect(renewed.get("X-CSRF-Token")).toBe("renewed");
  view.rerender(<></>);
  await act(async () => finish());
  await waitFor(() =>
    expect(client.getQueryState(notificationQueryKey("a"))?.isInvalidated).toBe(
      true,
    ),
  );
  expect(client.getQueryState(["a", "calendar"])?.isInvalidated).toBe(false);
  expect(loadDevices).toHaveBeenCalledTimes(1);
  view.rerender(<Editor />);
  expect(await screen.findByText("No devices enabled.")).toBeVisible();
  expect(loadDevices).toHaveBeenCalledTimes(2);
  expect(writes).toHaveLength(2);
});

it.each([null, "local"])(
  "locks new device actions while refreshing the list and keeps reminders editable (%s)",
  async (hash) => {
    const { execute } = setup(hash, [device], true);
    const action = hash ? /Revoke notifications/ : "Enable on this device";
    await screen.findByText(
      hash
        ? "Notifications enabled on this device"
        : "Notifications are off on this device",
    );
    const button = screen.getByRole("button", { name: action });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(execute).not.toHaveBeenCalled();
    expect(subscribeBrowserPush).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Scheduled task reminders")).toBeEnabled();
  },
);

it("waits for the new list's browser fingerprint before offering a second enrollment", async () => {
  const { replaceSubscriptions } = setup(null, []);
  expect(
    await screen.findByRole("button", { name: "Enable on this device" }),
  ).toBeEnabled();
  let finish!: (hash: string) => void;
  vi.mocked(currentBrowserPushHash).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  replaceSubscriptions([device]);
  const enable = screen.queryByRole("button", {
    name: "Enable on this device",
  });
  if (enable) expect(enable).toBeDisabled();
  await act(async () => finish("local"));
  expect(
    await screen.findByText("Notifications enabled on this device"),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Enable on this device" }),
  ).not.toBeInTheDocument();
});
