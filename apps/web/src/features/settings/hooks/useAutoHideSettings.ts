"use client";
import { useMutation } from "@tanstack/react-query";
import { errorMessage, type Execute } from "../../../shared/api/apiClient";
import type { Settings } from "../../../shared/api/domainTypes";

export function useAutoHideSettings({
  owner,
  settings,
  execute,
  publishSettings,
  onError,
}: {
  owner: string;
  settings: Pick<Settings, "revision" | "autoHideRecurring">;
  execute: Execute;
  publishSettings: (owner: string, saved: Settings) => void;
  onError: (message: string) => void;
}) {
  const update = useMutation({
    mutationFn: (checked: boolean) =>
      execute<Settings>("/settings", {
        method: "PATCH",
        body: {
          autoHideRecurring: checked,
          expectedRevision: settings.revision,
        },
        key: crypto.randomUUID(),
        owner,
      }),
    onSuccess: (saved) => publishSettings(owner, saved),
    onError: (error) => onError(errorMessage(error)),
  });
  return {
    checked: update.isPending ? update.variables : !!settings.autoHideRecurring,
    saving: update.isPending,
    save: update.mutate,
  };
}
