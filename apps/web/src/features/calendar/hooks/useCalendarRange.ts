"use client";
import { useMemo } from "react";
import type { CalendarRange } from "../../../shared/api/domainTypes";
import { useOwnedQuery } from "../../auth";

export function useCalendarRange({ from, to }: { from: string; to: string }) {
  const calendar = useOwnedQuery<CalendarRange>(
    "calendar",
    `/calendar?from=${from}&to=${to}`,
  );
  const calendarDays = useMemo(
    () => [
      ...(calendar.data?.days ?? []),
      ...(calendar.data?.overlappingHistory ?? []),
    ],
    [calendar.data?.days, calendar.data?.overlappingHistory],
  );
  return { calendar, calendarDays };
}
