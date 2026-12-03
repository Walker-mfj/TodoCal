"use client";
import { Alert } from "../../../../shared/components/Alert";
import { Button } from "../../../../shared/components/Button";

import { useState } from "react";
import { Repeat2 } from "lucide-react";
import { Dialog } from "../../../../shared/components/Dialog";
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
          <Button
            type="button"
            disabled={busy}
            onClick={() => void choose("one")}
            loading={Boolean(busy && selected === "one")}
          >
            This occurrence
          </Button>
          <Button
            type="button"
            color="primary"
            variant="solid"
            disabled={busy || !allAvailable}
            onClick={() => void choose("following")}
            loading={Boolean(busy && selected === "following")}
          >
            This and following
          </Button>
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
        <Alert tone="error" role="alert">
          {error}
        </Alert>
      )}
    </Dialog>
  );
}
