"use client";
import type { components } from "../../../shared/api/apiTypes.generated";
import { useOwnedQuery } from "../../auth";

export function usePeriodReport(
  period: "week" | "month",
  date: string,
  enabled: boolean,
) {
  return useOwnedQuery<components["schemas"]["PeriodReport"]>(
    "period",
    `/reports/period?period=${period}&date=${date}`,
    enabled,
  );
}
