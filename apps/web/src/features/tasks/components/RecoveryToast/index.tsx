"use client";
import { Button } from "../../../../shared/components/Button";

import {
  errorMessage,
  isDefinitiveRejection,
  type Execute,
} from "../../../../shared/api/apiClient";
import { ToastNotice } from "../../../../shared/components/Toast";
import {
  useMutation,
  useQueryClient,
  useIsMutating,
} from "@tanstack/react-query";
import { taskMutationOptions } from "../../utils/taskMutation";

export type RecoveryItem = {
  kind: "task" | "series" | "completion";
  id: string;
  revision: number;
};
export function RecoveryToast({
  owner,
  item,
  execute,
  connected,
  onRestored,
  onDismiss,
}: {
  owner: string;
  item: RecoveryItem;
  execute: Execute;
  connected: boolean;
  onRestored: () => void;
  onDismiss: () => void;
}) {
  const client = useQueryClient();
  const options = taskMutationOptions(
    owner,
    `restore:${item.kind}:${item.id}:${item.revision}`,
    execute,
  );
  const mutation = useMutation(options);
  const busy = useIsMutating({ mutationKey: options.mutationKey }) > 0;
  const uncertain = mutation.isError && !isDefinitiveRejection(mutation.error);
  const restore = () => {
    if (!connected || client.isMutating({ mutationKey: options.mutationKey }))
      return;
    mutation.mutate(
      uncertain
        ? { ...mutation.variables, retry: true }
        : {
            path:
              item.kind === "completion"
                ? `/tasks/${item.id}/completion`
                : `/${item.kind === "task" ? "tasks" : "series"}/${item.id}/restore`,
            method: "POST",
            body: {
              expectedRevision: item.revision,
              ...(item.kind === "completion" && { complete: false }),
            },
            key: crypto.randomUUID(),
          },
      { onSuccess: onRestored },
    );
  };
  return (
    <ToastNotice
      tone={mutation.isError ? "error" : "success"}
      duration={busy || mutation.isError ? 0 : 10000}
      onDismiss={onDismiss}
    >
      <span>
        {item.kind === "completion"
          ? "Task completed"
          : item.kind === "task"
            ? "Task deleted"
            : "Repeating tasks deleted"}
      </span>
      <Button
        disabled={!connected || busy}
        onClick={restore}
        loading={mutation.isPending}
      >
        {uncertain || (mutation.isPending && mutation.variables.retry)
          ? "Retry restore"
          : "Undo"}
      </Button>
      {mutation.isError && <p>{errorMessage(mutation.error)}</p>}
    </ToastNotice>
  );
}
