"use client";
import { useMemo } from "react";
import type { CalendarRange } from "../../../shared/api/domainTypes";
import { useQueryClient } from "@tanstack/react-query";
import { handleBackgroundTask } from "../../../shared/utils/handleBackgroundTask";
import { useOwnedQuery, useSession } from "../../auth";

function calendarPath(from: string, to: string) {
  return `/calendar?from=${from}&to=${to}&compact=true`;
}

export function useCalendarRange(
  { from, to }: { from: string; to: string },
  enabled: boolean,
) {
  const calendar = useOwnedQuery<CalendarRange>(
    "calendar",
    calendarPath(from, to),
    enabled,
  );
  const calendarDays = useMemo(
    () => [
      ...(calendar.data?.days ?? []),
      ...(calendar.data?.overlappingHistory ?? []),
    ],
    [calendar.data?.days, calendar.data?.overlappingHistory],
  );
  const client = useQueryClient();
  const { session, read } = useSession();
  function loadMonth(start: string, end: string) {
    if (!enabled || !session || (from === start && to === end)) return;
    // Start the selected range while FullCalendar sizes the month. The
    // subscribed query shares the pending request via the same owner and key.
    const owner = session.user.id;
    const path = calendarPath(start, end);
    handleBackgroundTask(
      client.prefetchQuery({
        queryKey: [owner, "calendar", path],
        queryFn: ({ signal }) => read<CalendarRange>(path, { signal, owner }),
      }),
    );
  }
  return { calendar, calendarDays, loadMonth };
}
