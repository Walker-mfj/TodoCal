import { mutationOptions } from "@tanstack/react-query";
import type { Execute } from "../../../shared/api/apiClient";

// Keep the original variables on the observer so an explicit retry can send
// the same body and key. Closing the task UI ends this recovery lifetime.
export type TaskWrite = {
  path: string;
  method: "POST" | "DELETE";
  body: Record<string, unknown>;
  key: string;
  retry?: boolean;
  onConfirmed?: () => void;
};

export function taskMutationOptions(
  owner: string,
  action: string,
  execute: Execute,
) {
  return mutationOptions({
    mutationKey: [owner, "task-write", action] as const,
    gcTime: 0,
    networkMode: "always",
    retry: false,
    mutationFn: ({ path, method, body, key }: TaskWrite) =>
      execute(path, { method, body, key, owner }),
  });
}
