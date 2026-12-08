"use client";
import { Button } from "../../../../shared/components/Button";
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";
import type { FocusController } from "../../hooks/useFocus";

export function TimerRecoveryActions({ focus }: { focus: FocusController }) {
  const actions = usePendingAction();
  const { command } = focus;
  if (command.uncertain || command.retrying)
    return (
      <Button
        disabled={!focus.connected || focus.query.isPending || command.busy}
        loading={actions.isPending("retry") && focus.connected}
        onClick={() => void actions.run("retry", focus.retry)}
      >
        Retry timer action
      </Button>
    );
  if (
    command.blocked ||
    command.conflict ||
    command.record?.status === "rejected"
  )
    return (
      <Button onClick={command.dismiss}>
        {command.blocked ? "Discard saved timer action" : "Dismiss timer error"}
      </Button>
    );
  return null;
}
