"use client";
import { useFrontendVersion } from "../../hooks/useFrontendVersion";
import { RefreshCw } from "lucide-react";
import { useConfirm } from "@digitalhome/ui/AppDialog";
import { Button } from "@digitalhome/ui/Button";
import styles from "./index.module.css";

export function UpdateButton() {
  const confirm = useConfirm();
  const available = useFrontendVersion();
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
          await confirm(
            "TodoCal will reload to apply the update. Save your changes first.",
            {
              title: "A TodoCal update is ready",
              cancelLabel: "Later",
              confirmLabel: "Update now",
            },
          )
        )
          window.location.reload();
      }}
    >
      <RefreshCw size={16} aria-hidden="true" />
      <span className={styles["nav-label"]}>Update available</span>
    </Button>
  );
}
