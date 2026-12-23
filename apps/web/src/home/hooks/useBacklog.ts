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
  // Closing the panel detaches the observer and cancels outstanding batches.
  const cursor = enabled && open ? first.data?.nextCursor : undefined;
  const visible = new Set(first.data?.items.map((task) => task.id));
  // The API pages by UUID. A locally positioned task can fall beyond page one.
  const missing = order.filter(
    (id) =>
      cursor &&
      id > cursor &&
      !visible.has(id) &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id),
  );
  const extra = useQuery({
    queryKey: [owner, "unscheduled", cursor, missing],
    enabled: enabled && open && missing.length > 0,
    queryFn: async ({ signal }) => {
      const matches: Task[] = [];
      // Fetch saved IDs directly. A deleted or rescheduled ID must not
      // force a cursor walk through the entire account.
      for (let offset = 0; offset < missing.length; offset += 100) {
        signal.throwIfAborted();
        const ids = missing.slice(offset, offset + 100);
        const page = await read<Page>(
          `${path}&limit=100&ids=${encodeURIComponent(ids.join(","))}`,
          { owner, signal },
        );
        const wanted = new Set(ids);
        matches.push(...page.items.filter((task) => wanted.has(task.id)));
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
