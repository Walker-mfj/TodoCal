"use client";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useSession } from "../../auth";
import type { Task } from "../../../shared/api/domainTypes";

type Page = { items: Task[]; nextCursor: string | null };

export function useFocusTasks(focusDate: string) {
  const { session, read } = useSession();
  const choices = useInfiniteQuery({
    queryKey: [session?.user.id, "focus-task-choices", focusDate],
    initialPageParam: null as string | null,
    getNextPageParam: (page: Page) => page.nextCursor,
    queryFn: async ({ signal, pageParam }) => {
      const params = new URLSearchParams({ limit: "100", view: "today" });
      if (pageParam) params.set("cursor", pageParam);
      const page = await read<Page>(`/tasks?${params}`, {
        signal,
        owner: session?.user.id,
      });
      return {
        ...page,
        items: page.items.filter((task) => task.scheduledDate === focusDate),
      };
    },
    select: (data) => data.pages.flatMap((page) => page.items),
  });
  return choices;
}
