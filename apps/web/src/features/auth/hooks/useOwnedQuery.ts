"use client";
import { useQuery } from "@tanstack/react-query";
import { ownedQueryOptions } from "@digitalhome/api-client/ownedQueryOptions";
import { useSession } from "../components/SessionProvider";

export function useOwnedQuery<T>(
  name: string,
  path: string,
  enabled = true,
  refetchInterval: number | false = false,
) {
  const { session, read } = useSession();
  return useQuery({
    ...ownedQueryOptions<T>([session?.user.id, name, path], read),
    enabled: !!session && enabled,
    refetchInterval,
  });
}
