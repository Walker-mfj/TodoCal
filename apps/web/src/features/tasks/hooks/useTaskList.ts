"use client";
import { useQueryClient } from "@tanstack/react-query";
import type { Execute } from "../../../shared/api/apiClient";
import type { components } from "../../../shared/api/apiTypes.generated";
import type { Task } from "../../../shared/api/domainTypes";
import { useOwnedQuery } from "../../auth";
import { ownedQueryOptions } from "@digitalhome/api-client/ownedQueryOptions";

export function useTaskGroups() {
  return useOwnedQuery<components["schemas"]["GroupList"]>("groups", "/groups");
}

export function useTaskList({
  params,
  enabled,
  hasTaskFilters,
  autoHideRecurring,
}: {
  params: URLSearchParams;
  enabled: boolean;
  hasTaskFilters: boolean;
  autoHideRecurring: boolean;
}) {
  const tasks = useOwnedQuery<components["schemas"]["TaskPage"]>(
    "tasks",
    `/tasks?${params}`,
    enabled,
    autoHideRecurring ? 60_000 : false,
  );
  const checkForTasks =
    enabled && hasTaskFilters && tasks.data?.items.length === 0 && !tasks.error;
  const anyTask = useOwnedQuery<components["schemas"]["TaskPage"]>(
    "tasks",
    "/tasks?limit=1",
    checkForTasks,
  );
  return {
    tasks,
    filteredEmpty: hasTaskFilters && anyTask.data?.items.length !== 0,
    checkingEmpty: checkForTasks && anyTask.isPending,
  };
}

export function useFetchTask(owner: string, read: Execute) {
  const client = useQueryClient();
  return (id: string) =>
    client.fetchQuery({
      ...ownedQueryOptions<Task>([owner, "task", `/tasks/${id}`], read),
      staleTime: 0,
    });
}
