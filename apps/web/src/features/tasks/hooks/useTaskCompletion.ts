"use client";
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  errorMessage,
  isDefinitiveRejection,
  type Execute,
} from "../../../shared/api/apiClient";
import type { Task } from "../../../shared/api/domainTypes";
import { taskMutationOptions, type TaskWrite } from "../utils/taskMutation";

// Completion and visibility share one pending command and one retry action.
export function useTaskCompletion({
  owner,
  connected,
  execute,
  onCompleted,
}: {
  owner: string;
  connected: boolean;
  execute: Execute;
  onCompleted: (task: Task) => void;
}) {
  const client = useQueryClient();
  const options = taskMutationOptions(owner, "workspace", execute);
  const mutation = useMutation(options);
  const filter = { mutationKey: options.mutationKey };
  const writing = useIsMutating(filter) > 0;
  const uncertain = mutation.isError && !isDefinitiveRejection(mutation.error);

  function submit(write: TaskWrite) {
    if (!connected || client.isMutating(filter)) return;
    return mutation
      .mutateAsync(write, {
        onSuccess: (result) => {
          if (write.path.endsWith("/completion")) onCompleted(result as Task);
        },
      })
      .catch(() => {
        // Keep the observer's error and original variables available for explicit retry.
      });
  }

  function complete(task: Pick<Task, "id" | "status" | "revision">) {
    if (uncertain) return;
    return submit({
      path: `/tasks/${task.id}/completion`,
      method: "POST",
      body: {
        complete: task.status !== "complete",
        expectedRevision: task.revision,
      },
      key: crypto.randomUUID(),
    });
  }

  async function setListVisibility(task: Task, hide: boolean) {
    if (uncertain) return;
    await submit({
      path: `/tasks/${task.id}/${hide && task.canHideOverdue ? "overdue" : "visibility"}/${hide ? "hide" : "show"}`,
      method: "POST",
      body: {},
      key: crypto.randomUUID(),
    });
  }

  return {
    complete,
    setListVisibility,
    blocked: !connected || writing || uncertain,
    notice: {
      error: mutation.isError ? errorMessage(mutation.error) : "",
      uncertain,
      retrying: mutation.isPending && !!mutation.variables.retry,
      retry: () => {
        if (!uncertain) return;
        return submit({ ...mutation.variables, retry: true });
      },
      dismiss: () => {
        if (mutation.isError && !uncertain) mutation.reset();
      },
    },
  };
}
