"use client";
import { PendingButton } from "../../../../shared/components/pendingButton/pendingButton";

import { bindStyles } from "../../../../shared/utils/classNames";
const cx = bindStyles();

import { useState } from "react";
import { Repeat2 } from "lucide-react";
import { Dialog } from "../../../../shared/components/dialog/dialog";
export function ScheduleScopeDialog({
  busy,
  error,
  allAvailable,
  onCancel,
  onChoose,
}: {
  busy: boolean;
  error: string;
  allAvailable: boolean;
  onCancel: () => void;
  onChoose: (scope: "one" | "following") => Promise<void>;
}) {
  const [selected, setSelected] = useState<"one" | "following" | null>(null);
  async function choose(scope: "one" | "following") {
    setSelected(scope);
    try {
      await onChoose(scope);
    } finally {
      setSelected(null);
    }
  }
  return (
    <Dialog
      title="Reschedule repeating task"
      icon={Repeat2}
      busy={busy}
      onDismiss={onCancel}
      description="Apply this schedule to this occurrence, or this and following occurrences? Finalized history stays unchanged. Other task details stay the same."
      actions={
        <>
          <PendingButton
            type="button"
            disabled={busy}
            onClick={() => void choose("one")}
            className={cx("", true)}
            pending={Boolean(busy && selected === "one")}
          >
            This occurrence
          </PendingButton>
          <PendingButton
            type="button"
            className={cx("primary", true)}
            disabled={busy || !allAvailable}
            onClick={() => void choose("following")}
            pending={Boolean(busy && selected === "following")}
          >
            This and following
          </PendingButton>
        </>
      }
    >
      {!allAvailable && (
        <p>
          To change the date of the whole series, choose an occurrence that
          already has a scheduled date. Removing a date applies to this
          occurrence only.
        </p>
      )}
      {error && (
        <p className={cx("error")} role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
