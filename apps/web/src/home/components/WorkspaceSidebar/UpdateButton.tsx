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
    let retry: number | undefined;
    function connect(): EventSource {
      const stream = new EventSource("/api/release-events");
      stream.onmessage = (event: MessageEvent<string>) => {
        if (event.data) setAvailable(event.data !== current);
      };
      stream.onerror = () => {
        if (stream.readyState !== EventSource.CLOSED) return;
        stream.onerror = null;
        retry = window.setTimeout(
          () => {
            active = connect();
          },
          5000 + Math.random() * 5000,
        );
      };
      return stream;
    }
    let active = connect();
    return () => {
      window.clearTimeout(retry);
      active.onerror = null;
      active.close();
    };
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
