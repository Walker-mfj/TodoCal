"use client";
import { useEffect, useState } from "react";
import { subscribeToFocusAndVisibility } from "../../../shared/utils/focusAndVisibility";

export function permissionBlocked() {
  return (
    typeof Notification !== "undefined" && Notification.permission === "denied"
  );
}

export function useBrowserPermission() {
  const [blocked, setBlocked] = useState(permissionBlocked);
  function check() {
    const denied = permissionBlocked();
    setBlocked(denied);
    return denied;
  }
  useEffect(() => subscribeToFocusAndVisibility(check), []);
  return { blocked, check };
}
