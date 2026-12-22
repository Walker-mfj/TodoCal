"use client";
import { useEffect, useState } from "react";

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
  useEffect(() => {
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return { blocked, check };
}
