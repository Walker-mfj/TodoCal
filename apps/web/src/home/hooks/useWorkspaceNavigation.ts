"use client";
import { useEffect, useState } from "react";
import {
  readSessionJson,
  sessionStore,
} from "../../shared/utils/sessionStorage";

function notificationDestination() {
  if (typeof window === "undefined") return null;
  const destination = new URLSearchParams(window.location.search).get(
    "notification",
  );
  return destination === "focus" || destination === "calendar"
    ? destination
    : null;
}

export function useWorkspaceNavigation(owner: string) {
  const navigationKey = `focus:navigation:${owner}`;
  const [initial] = useState(() => {
    const saved = readSessionJson<{ page: string; focus?: boolean }>(
      navigationKey,
    );
    const valid =
      saved &&
      ["calendar", "tasks", "progress", "groups", "settings"].includes(
        saved.page,
      );
    const destination = notificationDestination();
    return {
      page: valid && !destination ? saved.page : "calendar",
      focus: destination === "focus" || Boolean(valid && saved.focus === true),
    };
  });
  const [page, updatePage] = useState(initial.page);
  const [showFocus, setShowFocus] = useState(initial.focus);
  useEffect(() => {
    sessionStore.setItem(
      navigationKey,
      JSON.stringify({ page, focus: showFocus }),
    );
  }, [navigationKey, page, showFocus]);
  useEffect(() => {
    if (!notificationDestination()) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("notification");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }, []);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem("focus:ui:sidebar-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const toggleSidebar = () => {
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    try {
      localStorage.setItem("focus:ui:sidebar-collapsed", String(collapsed));
    } catch {
      /* Keep the current state even if storage is unavailable. */
    }
  };
  return {
    page,
    updatePage,
    showFocus,
    setShowFocus,
    sidebarCollapsed,
    toggleSidebar,
  };
}
