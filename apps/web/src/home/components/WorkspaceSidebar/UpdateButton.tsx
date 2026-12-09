"use client";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useConfirm } from "../../../shared/components/AppDialog";
import { Button } from "../../../shared/components/Button";
import styles from "./index.module.css";

export function UpdateButton() {
  const confirm = useConfirm();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const current = process.env["NEXT_PUBLIC_BUILD_ID"];
    if (!current) return;
    const events = new EventSource("/api/release-events");
    events.onmessage = (event: MessageEvent<string>) => {
      if (event.data) setAvailable(event.data !== current);
    };
    return () => events.close();
  }, []);
  if (!available) return null;
  return (
    <Button
      className={styles["update"]}
      color="primary"
      variant="filled"
      aria-label="Update available. Reload TodoCal"
      title="Reload to use the latest version of TodoCal"
      onClick={async () => {
        if (
          await confirm("Save any unfinished edits before reloading.", {
            title: "Reload to update TodoCal?",
            cancelLabel: "Not now",
            confirmLabel: "Reload now",
          })
        )
          window.location.reload();
      }}
    >
      <RefreshCw size={16} aria-hidden="true" />
      <span className={styles["nav-label"]}>Update available</span>
    </Button>
  );
}
