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
        const result = await apiFetch<Session>("/auth/me").catch((error) => {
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
  useEffect(() => {
    handleBackgroundTask(refresh());
    const tick = () => {
      if (document.visibilityState === "visible")
        handleBackgroundTask(refresh());
    };
    const offline = () => setConnected(false);
    const online = () => {
      handleBackgroundTask(refresh().then(() => client.invalidateQueries()));
    };
    window.addEventListener("focus", tick);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", tick);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("focus-calendar");
      channel.current.onmessage = (event) => {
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
  }, [refresh, client, clear]);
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
            e.status === 503 ||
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
      const affected = {
        queryKey: [owner],
        predicate: (query) =>
          !(
            options.backgroundInvalidation &&
            path === "/settings/workspace" &&
            query.queryKey[1] === "notifications"
          ),
      } satisfies QueryFilters;
      const refreshAfterCommit = async () => {
        // invalidateQueries can reuse an in-flight *initial* GET. Its snapshot
        // may predate this write, even when it resolves after the response.
        await client.cancelQueries({
          ...affected,
          predicate: (query) =>
            query.state.data === undefined &&
            query.state.fetchStatus !== "idle" &&
            affected.predicate(query),
        });
        if (scope === current.current) await client.invalidateQueries(affected);
      };
      try {
        const result = await request<T>(path, options);
        if (scope !== current.current)
          throw new ApiError(401, "Account changed", "account_changed");
        if (options.backgroundInvalidation)
          handleBackgroundTask(refreshAfterCommit());
        else await refreshAfterCommit();
        if (scope === current.current) channel.current?.postMessage("changed");
        return result;
      } catch (error) {
        if (
          scope === current.current &&
          error instanceof ApiError &&
          error.status === 409
        ) {
          const update = Promise.all([
            client.invalidateQueries({ queryKey: [owner] }),
            refresh(),
          ]);
          if (options.backgroundInvalidation) handleBackgroundTask(update);
          else await update;
        }
        throw error;
      }
    },
    [request, connected, client, refresh],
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
