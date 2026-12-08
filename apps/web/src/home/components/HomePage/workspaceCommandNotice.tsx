"use client";
import { Button } from "../../../shared/components/Button";
import { ToastNotice } from "../../../shared/components/Toast";
import type { UseMutationResult } from "@tanstack/react-query";
import type { TaskWrite } from "../../../features/tasks";
import {
  errorMessage,
  isDefinitiveRejection,
} from "../../../shared/api/apiClient";

export function WorkspaceCommandNotice({
  message,
  mutation,
  connected,
  onRetry,
  onDismiss,
}: {
  message: string;
  mutation: UseMutationResult<unknown, Error, TaskWrite>;
  connected: boolean;
  onRetry: () => void | Promise<unknown>;
  onDismiss: () => void;
}) {
  const retrying = mutation.isPending && !!mutation.variables.retry;
  const uncertain = mutation.isError && !isDefinitiveRejection(mutation.error);
  const error = mutation.isError ? errorMessage(mutation.error) : "";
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
      onDismiss={onDismiss}
    >
      {retrying ? "Confirming the previous request…" : message || error}
      {(retrying || uncertain) && (
        <Button
          disabled={!connected || mutation.isPending}
          onClick={onRetry}
          loading={retrying}
        >
          Retry request
        </Button>
      )}
    </ToastNotice>
  );
}
