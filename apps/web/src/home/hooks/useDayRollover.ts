import { handleBackgroundTask } from "../../shared/utils/handleBackgroundTask";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { dayReportQueryName } from "../../features/analytics";

export function useDayRollover(owner: string, date: string) {
  const client = useQueryClient();
  const previous = useRef({ owner, date });
  useEffect(() => {
    const last = previous.current;
    previous.current = { owner, date };
    if (last.owner !== owner || last.date === date) return;
    // Keep the selected range, but refresh server-computed historical status
    // and progress. Inactive queries are marked stale for their next mount.
    handleBackgroundTask(
      client.invalidateQueries({
        predicate: ({ queryKey }) =>
          queryKey[0] === owner &&
          ["calendar", "period", dayReportQueryName, "tasks"].includes(
            String(queryKey[1]),
          ),
      }),
    );
  }, [client, owner, date]);
}
