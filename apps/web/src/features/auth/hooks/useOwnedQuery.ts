"use client";
import { queryOptions, useQuery } from "@tanstack/react-query";
import type { Execute } from "../../../shared/api/apiClient";
import { useSession } from "../components/SessionProvider";

export function ownedQueryOptions<T>(
  owner: string | undefined,
  name: string,
  path: string,
  read: Execute,
) {
  return mappedOwnedQueryOptions(owner, name, path, read, (data: T) => data);
}

export function mappedOwnedQueryOptions<T, R>(
  owner: string | undefined,
  name: string,
  path: string,
  read: Execute,
  map: (data: T) => R,
) {
  return queryOptions({
    queryKey: [owner, name, path],
    queryFn: async ({ signal }) => {
      // Strict Mode can unsubscribe synchronously during its mount check.
      // Let that cancellation settle before starting network work.
      await Promise.resolve();
      signal.throwIfAborted();
      return map(await read<T>(path, { signal, owner }));
    },
  });
}

export function useOwnedQuery<T>(
  name: string,
  path: string,
  enabled = true,
  refetchInterval: number | false = false,
) {
  const { session, read } = useSession();
  return useQuery({
    ...ownedQueryOptions<T>(session?.user.id, name, path, read),
    enabled: !!session && enabled,
    refetchInterval,
  });
}
