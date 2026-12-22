"use client";
import { useEffect, useSyncExternalStore } from "react";
import { captureException } from "@sentry/browser";
import { Button } from "../shared/components/Button";

function subscribe(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
export function ErrorRecovery({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  useEffect(() => {
    captureException(error);
  }, [error]);
  const chunk =
    error.name === "ChunkLoadError" ||
    /^(Failed to load chunk|Loading (CSS )?chunk |Failed to fetch dynamically imported module)/.test(
      error.message,
    );
  if (!online)
    return (
      <>
        <p>
          You’re offline. Reconnect before trying again. Keep this tab open to
          protect unsaved changes.
        </p>
        <Button onClick={reset}>Try again</Button>
      </>
    );
  if (chunk)
    return (
      <>
        <p>
          Part of TodoCal could not load. Save any open drafts before reloading.
          After reload, check pending changes before submitting again.
        </p>
        <Button onClick={() => window.location.reload()}>Reload TodoCal</Button>
      </>
    );
  return (
    <>
      <p>Please try again.</p>
      <Button onClick={reset}>Try again</Button>
    </>
  );
}
