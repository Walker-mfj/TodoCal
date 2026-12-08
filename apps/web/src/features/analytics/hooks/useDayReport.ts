"use client";
import { useOwnedQuery } from "../../auth";
import type { components } from "../../../shared/api/apiTypes.generated";

export const dayReportQueryName = "day";

export function useDayReport(date: string | null | undefined) {
  return useOwnedQuery<components["schemas"]["AnalyticsDay"]>(
    dayReportQueryName,
    `/reports/days/${date ?? ""}`,
    !!date,
  );
}
