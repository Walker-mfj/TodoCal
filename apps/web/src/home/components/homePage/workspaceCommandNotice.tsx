"use client";
import { PendingButton } from "../../../shared/components/pendingButton/pendingButton";
import { ToastNotice } from "../../../shared/components/toast/toast";
import type { useCommand } from "../../../shared/hooks/useCommand";
import { usePendingAction } from "../../../shared/hooks/usePendingAction";
import { bindStyles } from "../../../shared/utils/classNames";
const cx = bindStyles();

export function WorkspaceCommandNotice({
  message,
  command,
  connected,
  onRetry,
  onDismiss,
}: {
  message: string;
  command: ReturnType<typeof useCommand>;
  connected: boolean;
  onRetry: () => Promise<void>;
  onDismiss: () => void;
}) {
  const actions = usePendingAction();
  const retrying = actions.isPending("retry");
  if (!retrying && !message && !command.error) return null;
  return (
    <ToastNotice
      key={retrying ? "pending" : "result"}
      tone={
        retrying
          ? "info"
          : !command.error && message.startsWith("Confirm the pending save")
            ? "warning"
            : "error"
      }
      duration={retrying || command.uncertain ? 0 : undefined}
      resetKey={retrying ? undefined : message || command.error}
      onDismiss={onDismiss}
    >
      {retrying ? "Confirming the previous request…" : message || command.error}
      {(retrying || command.uncertain) && (
        <PendingButton
          disabled={!connected || command.busy}
          onClick={() => void actions.run("retry", onRetry)}
          className={cx("", true)}
          pending={retrying}
        >
          Retry request
        </PendingButton>
      )}
    </ToastNotice>
  );
}
