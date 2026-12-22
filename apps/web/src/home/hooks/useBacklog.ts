import { useQuery } from "@tanstack/react-query";
import { useOwnedQuery, useSession } from "../../features/auth";
import type { Task } from "../../shared/api/domainTypes";
import { useTaskOrder } from "./useTaskOrder";

type Page = { items: Task[]; nextCursor: string | null };
const path = "/tasks?view=unscheduled&status=incomplete";

export function useBacklog(enabled: boolean, open: boolean) {
  const { session, read } = useSession();
  const owner = session!.user.id;
  const first = useOwnedQuery<Page>("unscheduled", `${path}&limit=20`, enabled);
  const order = useTaskOrder(owner);
  // Detach from a paginating query when its consumer disappears. This also
  // aborts an in-flight page before it can start another cursor request.
  const cursor = enabled && open ? first.data?.nextCursor : undefined;
  const visible = new Set(first.data?.items.map((task) => task.id));
  // The API pages by UUID. A locally positioned task can fall beyond page one.
  const missing = order.filter(
    (id) => cursor && id > cursor && !visible.has(id),
  );
  const extra = useQuery({
    queryKey: [owner, "unscheduled", cursor, missing],
    enabled: enabled && open && missing.length > 0,
    queryFn: async ({ signal }) => {
      const wanted = new Set(missing);
      const matches: Task[] = [];
      let next = cursor;
      while (next && wanted.size) {
        signal.throwIfAborted();
        const page: Page = await read<Page>(
          `${path}&limit=100&cursor=${encodeURIComponent(next)}`,
          { owner, signal },
        );
        for (const task of page.items) {
          if (wanted.delete(task.id)) matches.push(task);
        }
        next = page.nextCursor;
        for (const id of wanted) if (next && id <= next) wanted.delete(id);
      }
      return matches;
    },
  });
  return {
    error: first.error ?? extra.error,
    data: first.data && {
      ...first.data,
      items: [
        ...first.data.items,
        ...(extra.data ?? []).filter((task) => !visible.has(task.id)),
      ],
    },
  };
}
