"use client";
import { useId, useState } from "react";
import { Alert } from "../../../../shared/components/Alert";
import { Button } from "../../../../shared/components/Button";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";

const cx = bindStyles(styles);

export function BrowserPermissionNotice({ check }: { check: () => boolean }) {
  const helpId = useId();
  const [help, setHelp] = useState(false);
  const [checked, setChecked] = useState(false);
  return (
    <Alert as="div" tone="warning" className={cx("permission-notice")}>
      <strong>Blocked in browser</strong>
      <p role="status">
        {checked
          ? "Notifications are still blocked in this browser."
          : "Your browser is currently blocking notifications for TodoCal."}
      </p>
      <div className={cx("permission-actions")}>
        <Button
          type="button"
          aria-controls={helpId}
          aria-expanded={help}
          onClick={() => setHelp(!help)}
        >
          {help ? "Hide instructions" : "How to allow"}
        </Button>
        <Button
          type="button"
          color="primary"
          variant="filled"
          onClick={() => setChecked(check())}
        >
          Check again
        </Button>
      </div>
      <p id={helpId} hidden={!help}>
        Open this site's permissions in your browser settings and allow
        notifications. Then return here and select Check again.
      </p>
    </Alert>
  );
}
