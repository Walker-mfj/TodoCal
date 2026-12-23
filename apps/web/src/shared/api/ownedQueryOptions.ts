import { queryOptions } from "@tanstack/react-query";
import type { Execute } from "./apiClient";

type OwnedQueryKey = readonly [
  owner: string | undefined,
  name: string,
  path: string,
];

export function ownedQueryOptions<T>(queryKey: OwnedQueryKey, read: Execute) {
  return mappedOwnedQueryOptions(queryKey, read, (data: T) => data);
}

export function mappedOwnedQueryOptions<T, R>(
  queryKey: OwnedQueryKey,
  read: Execute,
  map: (data: T) => R,
) {
  return queryOptions({
    queryKey,
    queryFn: async ({ signal, queryKey: [owner, , path] }) => {
      // Strict Mode can unsubscribe synchronously during its mount check.
      // Let that cancellation settle before starting network work.
      await Promise.resolve();
      signal.throwIfAborted();
      return map(await read<T>(path, { signal, owner }));
    },
  });
}
