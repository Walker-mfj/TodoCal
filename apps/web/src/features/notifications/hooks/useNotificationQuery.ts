"use client";
import { handleBackgroundTask } from "../../../shared/utils/handleBackgroundTask";
import { useEffect } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { components } from "../../../shared/api/apiTypes.generated";
import type { Execute } from "../../../shared/api/apiClient";

type NotificationState = components["schemas"]["NotificationState"];
type NotificationPreferences = NotificationState["preferences"];
// A PATCH receipt can arrive after the cached device list was evicted.
type NotificationData =
  | NotificationState
  | Pick<NotificationState, "preferences">;

export const notificationQueryKey = (owner: string) =>
  [owner, "notifications", "/notifications"] as const;

function reconcile(
  previous: NotificationData | undefined,
  next: NotificationData,
): NotificationData {
  return previous && previous.preferences.revision > next.preferences.revision
    ? { ...next, preferences: previous.preferences }
    : next;
}

export function publishPreferences(
  client: QueryClient,
  owner: string,
  preferences: NotificationPreferences,
) {
  client.setQueryData<NotificationData>(
    notificationQueryKey(owner),
    (previous) => reconcile(previous, { ...previous, preferences }),
  );
}

export function useNotificationQuery(owner: string, read: Execute) {
  const query = useQuery<NotificationData>({
    queryKey: notificationQueryKey(owner),
    queryFn: async ({ signal }) => {
      await Promise.resolve();
      signal.throwIfAborted();
      return read<NotificationState>("/notifications", { owner, signal });
    },
    structuralSharing: (previous, next) =>
      reconcile(
        previous as NotificationData | undefined,
        next as NotificationData,
      ),
  });
  // TanStack observes visibility changes. Also refresh when focus returns
  // between windows without the document ever becoming hidden.
  const { refetch } = query;
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === "visible")
        handleBackgroundTask(refetch({ cancelRefetch: false }));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);
  return {
    state: query.data && "subscriptions" in query.data ? query.data : null,
    error: query.error,
    deviceActionsDisabled: query.fetchStatus !== "idle" || query.isError,
    reload: async () => {
      const result = await refetch();
      return !result.isError && result.data && "subscriptions" in result.data
        ? result.data
        : null;
    },
  };
}
