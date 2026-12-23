import {
  ApiError,
  createApiClient,
  type Execute,
} from "@digitalhome/api-client";
import {
  createAuthClient,
  type IdentitySession,
} from "@digitalhome/auth-client";
import { subscribeToFocusAndVisibility } from "@digitalhome/utils/focusAndVisibility";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";

const auth = createAuthClient(createApiClient({ basePath: "/api/v1" }));
export type Account = { user: IdentitySession["user"]; request: Execute };
type State = Account | "loading" | "signed-out" | "offline";

// Never cache a ledger or credential in browser storage. Each owner receives a
// separate request function whose lifetime ends at logout or account switch.
export function createSession() {
  let current: State = "loading";
  let identity: IdentitySession | null = null;
  const listeners = new Set<() => void>();
  let channel: BroadcastChannel | undefined;
  let pending: Promise<void> | undefined;
  function publish(state: State) {
    if (typeof state === "string") identity = null;
    current = state;
    for (const notify of listeners) notify();
  }
  function accept(next: IdentitySession) {
    identity = next;
    if (typeof current !== "string" && current.user.id === next.user.id) return;
    const active = () => current === account;
    const account: Account = {
      user: next.user,
      request: async <T>(path: string, options = {}) => {
        if (!active()) throw new DOMException("Account changed", "AbortError");
        try {
          const result = await auth.request<T>(
            identity,
            path,
            options,
            active,
            accept,
          );
          if (!active())
            throw new DOMException("Account changed", "AbortError");
          return result;
        } catch (error) {
          if (active() && error instanceof ApiError && error.status === 401)
            publish("signed-out");
          throw error;
        }
      },
    };
    publish(account);
  }
  function restore() {
    if (pending) return pending;
    const run = auth
      .restoreSession()
      .then((session) => {
        if (pending === run) accept(session);
      })
      .catch((error: unknown) => {
        if (pending === run)
          publish(
            error instanceof ApiError && error.status === 401
              ? "signed-out"
              : "offline",
          );
      })
      .finally(() => {
        if (pending === run) pending = undefined;
      });
    pending = run;
    return run;
  }
  function subscribe(notify: () => void) {
    listeners.add(notify);
    if (listeners.size === 1) {
      if (typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel("focus-calendar");
        channel.onmessage = ({ data }) => {
          if (data === "session" || data?.type === "logout") {
            pending = undefined;
            publish("loading");
            handleBackgroundTask(restore());
          }
        };
      }
      handleBackgroundTask(restore());
    }
    const check = () => {
      if (!document.hidden) handleBackgroundTask(restore());
    };
    const detach = subscribeToFocusAndVisibility(check);
    window.addEventListener("pageshow", check);
    window.addEventListener("online", check);
    return () => {
      detach();
      window.removeEventListener("pageshow", check);
      window.removeEventListener("online", check);
      listeners.delete(notify);
      if (!listeners.size) {
        channel?.close();
        channel = undefined;
        pending = undefined;
      }
    };
  }
  async function login(email: string, password: string, register: boolean) {
    pending = undefined;
    await auth.authenticate(email, password, register);
    channel?.postMessage("session");
    await restore();
  }
  async function logout(owner: string) {
    try {
      await auth.logout(owner, () => {
        pending = undefined;
        publish("signed-out");
        channel?.postMessage({ type: "logout", owner });
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        pending = undefined;
        publish("signed-out");
        return;
      }
      throw error;
    }
  }
  return { subscribe, read: () => current, login, logout, restore };
}
