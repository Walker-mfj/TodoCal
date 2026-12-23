import {
  ApiError,
  type Execute,
  type RequestOptions,
} from "@digitalhome/api-client";

import type { components } from "./authTypes.generated";
export type IdentitySession = components["schemas"]["Session"];

function changed() {
  return new ApiError(401, "Account changed", "account_changed");
}

// All local clients sharing a cookie jar must serialize cookie mutations.
let localQueue: Promise<unknown> = Promise.resolve();

// Every request that can write authentication cookies uses this same lock.
// Web Locks coordinate tabs; the local queue also supports older browsers.
export function withSessionLock<T>(action: () => Promise<T>): Promise<T> {
  const task = localQueue
    .catch(() => {})
    .then(async () => {
      if (typeof navigator !== "undefined" && navigator.locks)
        return await navigator.locks.request("todocal-auth-refresh", action);
      return action();
    });
  localQueue = task.catch(() => {});
  return task;
}

export function createAuthClient<
  Session extends IdentitySession = IdentitySession,
>(apiFetch: Execute) {
  let pending: Promise<Session> | null = null;
  // Caller must hold withSessionLock; logout uses this without nesting locks.
  async function readOrRenewSession(): Promise<Session> {
    try {
      return await apiFetch<Session>("/auth/me");
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
    }
    await apiFetch("/auth/refresh", { method: "POST", body: {} });
    return apiFetch<Session>("/auth/me");
  }

  // Only called after an authentication failure, never on a background interval.
  function renewSession(): Promise<Session> {
    if (pending) return pending;
    const task = withSessionLock(readOrRenewSession).finally(() => {
      pending = null;
    });
    pending = task;
    return task;
  }

  // Hand the initial read to the provider once, under the same Web Lock as
  // login/logout. Never reuse a session after another tab can change the cookie.
  let takeInitial: (() => Promise<Session>) | undefined;

  function startSessionRestore() {
    if (!navigator.locks || document.hidden || takeInitial) return;

    let release: (() => void) | undefined;
    const discard = () => {
      if (takeInitial !== take) return;
      takeInitial = undefined;
      document.removeEventListener("visibilitychange", discard);
      release?.();
    };
    const task = withSessionLock(async () => {
      try {
        return await readOrRenewSession();
      } finally {
        // On a fast connection the response may beat hydration. Bound the
        // handoff so a broken bundle cannot keep other tabs waiting for React.
        if (takeInitial === take) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(discard, 150);
            release = () => {
              clearTimeout(timer);
              resolve();
            };
          });
        }
      }
    });
    function take(): Promise<Session> {
      discard();
      return task;
    }
    takeInitial = take;
    document.addEventListener("visibilitychange", discard);
    // The provider handles errors, including when the read fails before mount.
    task.catch(discard);
  }

  function restoreSession() {
    return takeInitial?.() ?? withSessionLock(readOrRenewSession);
  }

  function authenticate(email: string, password: string, register = false) {
    return withSessionLock(async () => {
      await apiFetch(register ? "/auth/register" : "/auth/login", {
        method: "POST",
        body: {
          email,
          password,
          ...(register
            ? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
            : {}),
        },
      });
    });
  }
  function logout(owner: string, onCleared?: () => void) {
    return withSessionLock(async () => {
      const latest = await readOrRenewSession();
      if (!owner || latest.user.id !== owner) throw changed();
      await apiFetch("/auth/logout", {
        method: "POST",
        body: {},
        owner,
        csrf: latest.csrfToken,
      });
      onCleared?.();
    });
  }

  // Only an explicit authentication or CSRF rejection can be retried. A
  // connection failure may mean a command already committed on the server.
  async function request<T>(
    session: Session | null,
    path: string,
    options: RequestOptions,
    active: () => boolean,
    publish: (session: Session) => void,
  ): Promise<T> {
    const owner = session?.user.id;
    if (options.owner && options.owner !== owner)
      throw new DOMException("Account changed", "AbortError");
    const send = (csrf: string | undefined) => {
      options.signal?.throwIfAborted();
      if (!active()) throw changed();
      return apiFetch<T>(path, { ...options, csrf, owner });
    };
    try {
      return await send(session?.csrfToken);
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.code === "account_changed" ||
        !(
          error.status === 401 ||
          (error.status === 403 && error.code === "csrf")
        )
      )
        throw error;
      options.signal?.throwIfAborted();
      if (!active() || !owner) throw changed();
      const renewed = await renewSession();
      if (!active() || renewed.user.id !== owner) throw changed();
      publish(renewed);
      return send(renewed.csrfToken);
    }
  }

  return {
    authenticate,
    logout,
    restoreSession,
    startSessionRestore,
    readOrRenewSession,
    renewSession,
    request,
  };
}
