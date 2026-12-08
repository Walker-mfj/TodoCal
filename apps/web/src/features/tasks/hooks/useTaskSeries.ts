"use client";
import { useOwnedQuery } from "../../auth";
import type { components } from "../../../shared/api/apiTypes.generated";

export function useTaskSeries(id: string | null | undefined) {
  return useOwnedQuery<components["schemas"]["RecurrenceSeries"]>(
    "series",
    `/series/${id ?? ""}`,
    !!id,
  );
}
