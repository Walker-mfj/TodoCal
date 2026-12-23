"use client";
import { handleBackgroundTask } from "../../../../shared/utils/handleBackgroundTask";
import { Alert } from "../../../../shared/components/Alert";

import { sessionStore } from "../../../../shared/utils/sessionStorage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  CancelledError,
  useQueryClient,
  type QueryFilters,
} from "@tanstack/react-query";
import {
  apiFetch,
  ApiError,
  type RequestOptions,
} from "../../../../shared/api/apiClient";
import {
  restoreSession,
  renewSession,
  readOrRenewSession,
  withSessionLock,
} from "../../utils/renewSession";
import type { Session } from "../../types/sessionTypes";
type State = {
  session: Session | null;
  loading: boolean;
  connected: boolean;
  expired: boolean;
  authenticate: (
    email: string,
    password: string,
    register: boolean,
  ) => Promise<void>;
  logout: () => Promise<void>;
  read: Execute;
  execute: Execute;
  refresh: () => Promise<void>;
  publishSettings: (owner: string, settings: Session["settings"]) => void;
};
function mutationScope(path: string) {
  if (path === "/focus") return "start";
  if (/^\/focus\/[\w-]+\/(pause|resume|end)$/.test(path)) return "timer";
  if (/^\/(tasks\/[\w-]+\/schedule|undo\/[\w-]+)$/.test(path))
    return "schedule";
  return null;
}

function affectedBy(scope: ReturnType<typeof mutationScope>, name: unknown) {
  if (!scope) return true;
  // A new interval has no accumulated duration yet. It is already visible
  // in history, task protection metadata and any open analytics.
  if (scope === "start")
    return ["focus", "task-focus", "task", "day", "period"].includes(
      String(name),
    );
  // Pausing or ending changes accumulated time on tasks and reports.
  return (
    name !== "notifications" &&
    name !== "groups" &&
    !(scope === "schedule" && name === "focus")
  );
}

function notificationChange(path: string) {
  return (
    path === "/notifications/preferences" ||
    path === "/notifications/subscriptions" ||
    path.startsWith("/notifications/subscriptions/")
  );
}

const Context = createContext<State | null>(null);
import type { Execute } from "../../../../shared/api/apiClient";
export function SessionProvider({ children }: { children: ReactNode }) {
  const storageUnavailable = useSyncExternalStore(
    sessionStore.subscribe,
    sessionStore.isUnavailable,
    () => false,
  );
  const client = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const current = useRef<{
    session: Session | null;
    refreshing: Promise<void> | null;
  }>({ session: null, refreshing: null });
  const [loading, setLoading] = useState(true),
    [connected, setConnected] = useState(true),
    [expired, setExpired] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const clear = useCallback(
    (wasExpired = false) => {
      current.current = { session: null, refreshing: null };
      setSession(null);
      setExpired(wasExpired);
      handleBackgroundTask(client.cancelQueries());
      client.clear();
      document.documentElement.dataset["mode"] = "light";
    },
    [client],
  );
  const publishSession = useCallback((incoming: Session) => {
    const previous = current.current.session;
    const next =
      previous?.user.id === incoming.user.id &&
      previous.settings.revision > incoming.settings.revision
        ? { ...incoming, settings: previous.settings }
        : incoming;
    current.current.session = next;
    setSession(next);
    document.documentElement.dataset["mode"] = next.settings.appearance;
  }, []);
  const publishSettings = useCallback(
    (owner: string, settings: Session["settings"]) => {
      const active = current.current.session;
      if (active?.user.id === owner) publishSession({ ...active, settings });
    },
    [publishSession],
  );
  const refresh = useCallback(() => {
    const scope = current.current;
    if (scope.refreshing) return scope.refreshing;
    scope.refreshing = (async () => {
      try {
        // Only initial restore needs a locked read. Keep routine checks
        // independent of login/logout, including the local queue fallback.
        const result =
          !scope.session && navigator.locks
            ? await restoreSession()
            : await apiFetch<Session>("/auth/me").catch((error) => {
                if (
                  scope === current.current &&
                  error instanceof ApiError &&
                  error.status === 401
                )
                  return renewSession();
                throw error;
              });
        if (scope !== current.current) return;
        if (scope.session && scope.session.user.id !== result.user.id) {
          clear();
        }
        publishSession(result);
        setLoading(false);
        setConnected(navigator.onLine);
        setExpired(false);
      } catch (e) {
        if (scope !== current.current) return;
        if (e instanceof ApiError && e.status === 401) {
          clear(!!scope.session);
        } else setConnected(false);
        setLoading(false);
      } finally {
        scope.refreshing = null;
      }
    })();
    return scope.refreshing;
  }, [clear, publishSession]);
  const refreshQueries = useCallback(
    async (scope: typeof current.current, affected: QueryFilters) => {
      // React Query can otherwise reuse an initial GET taken before the write.
      await client.cancelQueries({
        ...affected,
        predicate: (query) =>
          query.state.data === undefined &&
          query.state.fetchStatus !== "idle" &&
          (affected.predicate?.(query) ?? true),
      });
      if (scope === current.current) await client.invalidateQueries(affected);
    },
    [client],
  );
  useEffect(() => {
    handleBackgroundTask(refresh());
    const tick = () => {
      if (document.visibilityState === "visible")
        handleBackgroundTask(refresh());
    };
    const offline = () => setConnected(false);
    const online = () => {
      const scope = current.current;
      handleBackgroundTask(
        refresh().then(async () => {
          if (scope === current.current && scope.session)
            await refreshQueries(scope, { queryKey: [scope.session.user.id] });
        }),
      );
    };
    window.addEventListener("focus", tick);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", tick);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("focus-calendar");
      channel.current.onmessage = (event) => {
        const scope = current.current;
        if (
          event.data?.type === "changed" &&
          scope.session &&
          event.data.owner === scope.session.user.id &&
          ["start", "timer", "schedule"].includes(event.data.scope)
        ) {
          handleBackgroundTask(
            refreshQueries(scope, {
              queryKey: [scope.session.user.id],
              predicate: (query) =>
                affectedBy(event.data.scope, query.queryKey[1]),
            }),
          );
          return;
        }
        if (
          event.data?.type === "notifications" &&
          scope.session &&
          event.data.owner === scope.session.user.id
        ) {
          handleBackgroundTask(
            refreshQueries(scope, {
              queryKey: [scope.session.user.id, "notifications"],
            }),
          );
          return;
        }
        if (
          event.data?.type === "logout" &&
          typeof event.data.owner === "string"
        ) {
          sessionStore.clearOwner(event.data.owner);
          if (current.current.session?.user.id === event.data.owner) clear();
        }
        online();
      };
    }
    return () => {
      window.removeEventListener("focus", tick);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", tick);
      channel.current?.close();
      channel.current = null;
    };
  }, [refresh, refreshQueries, clear]);
  const request: Execute = useCallback(
    async <T,>(path: string, options: RequestOptions = {}) => {
      const scope = current.current;
      const auth = scope.session;
      if (options.owner && options.owner !== auth?.user.id)
        throw new DOMException("Account changed", "AbortError");
      try {
        const send = (csrf: string | undefined) =>
          apiFetch<T>(path, {
            ...options,
            csrf,
            owner: options.owner || auth?.user.id,
          });
        let out: T;
        try {
          out = await send(auth?.csrfToken);
        } catch (error) {
          if (options.signal?.aborted)
            throw new CancelledError({ silent: true });
          // These errors are emitted before mutation; never replay ambiguous
          // network/server failures, and never replay into a different account.
          if (
            !(error instanceof ApiError) ||
            error.code === "account_changed" ||
            !(
              error.status === 401 ||
              (error.status === 403 && error.code === "csrf")
            )
          )
            throw error;
          if (scope !== current.current)
            throw new ApiError(401, "Account changed", "account_changed");
          const renewed = await renewSession();
          if (
            scope !== current.current ||
            (auth && renewed.user.id !== auth.user.id)
          )
            throw new ApiError(401, "Account changed", "account_changed");
          publishSession(renewed);
          out = await send(renewed.csrfToken);
        }
        if (scope !== current.current)
          throw new ApiError(401, "Account changed");
        setConnected(navigator.onLine);
        return out;
      } catch (e) {
        // Query cancellation is expected when a view/period changes. Normalize
        // the browser's abort into React Query's silent cancellation rather than
        // propagating a native DOMException through the authentication chain.
        if (options.signal?.aborted) throw new CancelledError({ silent: true });
        if (e instanceof DOMException && e.name === "AbortError") throw e;
        if (scope === current.current) {
          if (e instanceof ApiError && e.status === 401) clear(true);
          // An HTTP 500 is a failed operation, not proof that the API is
          // unreachable. Keep explicit uncertain-command retry available.
          else if (
            !(e instanceof ApiError) ||
            e.status === 502 ||
            (e.status === 503 &&
              e.code !== "request_timeout" &&
              e.code !== "auth_busy") ||
            e.status === 504
          )
            setConnected(false);
        }
        throw e;
      }
    },
    [clear, publishSession],
  );
  const execute: Execute = useCallback(
    async <T,>(path: string, options: RequestOptions = {}) => {
      if (!navigator.onLine || !connected) throw new TypeError("Offline");
      const scope = current.current;
      const owner = scope.session?.user.id;
      const notifications = notificationChange(path);
      const change = mutationScope(path);
      const affected = {
        queryKey: notifications ? [owner, "notifications"] : [owner],
        predicate: (query) =>
          affectedBy(change, query.queryKey[1]) &&
          !(
            options.backgroundInvalidation &&
            path === "/settings/workspace" &&
            query.queryKey[1] === "notifications"
          ),
      } satisfies QueryFilters;
      const refreshAfterCommit = () => refreshQueries(scope, affected);
      try {
        const result = await request<T>(path, options);
        if (scope !== current.current)
          throw new ApiError(401, "Account changed", "account_changed");
        if (options.backgroundInvalidation)
          handleBackgroundTask(refreshAfterCommit());
        else await refreshAfterCommit();
        if (scope === current.current)
          channel.current?.postMessage(
            notifications
              ? { type: "notifications", owner }
              : change
                ? { type: "changed", owner, scope: change }
                : "changed",
          );
        return result;
      } catch (error) {
        if (
          scope === current.current &&
          error instanceof ApiError &&
          error.status === 409
        ) {
          const update = Promise.all([
            refreshQueries(
              scope,
              notifications ? affected : { queryKey: [owner] },
            ),
            refresh(),
          ]);
          if (options.backgroundInvalidation) handleBackgroundTask(update);
          else await update;
        }
        throw error;
      }
    },
    [request, connected, refreshQueries, refresh],
  );
  const authenticate = async (
    email: string,
    password: string,
    register: boolean,
  ) => {
    clear();
    await withSessionLock(() =>
      apiFetch(register ? "/auth/register" : "/auth/login", {
        method: "POST",
        body: {
          email,
          password,
          ...(register
            ? {
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              }
            : {}),
        },
      }),
    );
    await refresh();
    channel.current?.postMessage("session");
  };
  const logout = async () => {
    const owner = current.current.session?.user.id;
    await withSessionLock(async () => {
      const latest = await readOrRenewSession();
      if (!owner || latest.user.id !== owner)
        throw new ApiError(401, "Account changed", "account_changed");
      await apiFetch("/auth/logout", {
        method: "POST",
        body: {},
        owner,
        csrf: latest.csrfToken,
      });
      if (owner) sessionStore.clearOwner(owner);
      clear();
    });
    channel.current?.postMessage({ type: "logout", owner });
  };
  return (
    <Context.Provider
      value={{
        session,
        loading,
        connected,
        expired,
        authenticate,
        logout,
        publishSettings,
        read: request,
        execute,
        refresh,
      }}
    >
      {storageUnavailable && (
        <Alert tone="info" role="status">
          Browser storage is unavailable or full. Drafts and unconfirmed changes
          are kept only in this open page and may be lost on reload. Confirm
          pending changes before refreshing. Browser data may also remain after
          sign out if the browser blocks its removal.
        </Alert>
      )}
      {children}
    </Context.Provider>
  );
}
export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing session provider");
  return value;
}
