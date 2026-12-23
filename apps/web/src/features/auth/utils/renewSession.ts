import { apiFetch, ApiError } from "../../../shared/api/apiClient";
import type { Session } from "../types/sessionTypes";
let pending: Promise<Session> | null = null;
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

// Caller must hold withSessionLock; logout uses this without nesting locks.
export async function readOrRenewSession(): Promise<Session> {
  try {
    return await apiFetch<Session>("/auth/me");
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }
  await apiFetch("/auth/refresh", { method: "POST", body: {} });
  return apiFetch<Session>("/auth/me");
}

// Only called after an authentication failure, never on a background interval.
export function renewSession(): Promise<Session> {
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

export function startSessionRestore() {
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

export function restoreSession() {
  return takeInitial?.() ?? withSessionLock(readOrRenewSession);
}
