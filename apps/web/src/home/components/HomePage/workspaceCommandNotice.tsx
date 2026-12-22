"use client";
import { Button } from "../../../shared/components/Button";
import { ToastNotice } from "../../../shared/components/Toast";
import type { useTaskCompletion } from "../../../features/tasks";

export function WorkspaceCommandNotice({
  message,
  notice,
  connected,
  onDismiss,
}: {
  message: string;
  notice: ReturnType<typeof useTaskCompletion>["notice"];
  connected: boolean;
  onDismiss: () => void;
}) {
  const { error, retrying, uncertain } = notice;
  if (!retrying && !message && !error) return null;
  return (
    <ToastNotice
      key={retrying ? "pending" : "result"}
      tone={
        retrying
          ? "info"
          : !error && message.startsWith("Confirm the pending save")
            ? "warning"
            : "error"
      }
      dismissible={!uncertain}
      duration={retrying || uncertain ? 0 : undefined}
      resetKey={retrying ? undefined : message || error}
      onDismiss={() => {
        onDismiss();
        notice.dismiss();
      }}
    >
      {retrying ? "Confirming the previous request…" : message || error}
      {(retrying || uncertain) && (
        <Button
          disabled={!connected || retrying}
          onClick={notice.retry}
          loading={retrying}
        >
          Retry request
        </Button>
      )}
    </ToastNotice>
  );
}
