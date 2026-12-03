"use client";
import { Alert } from "../../../shared/components/Alert";
import { Input } from "../../../shared/components/Input";
import { Select } from "../../../shared/components/Select";
import { Button } from "../../../shared/components/Button";
import { LoadingRegion } from "../../../shared/components/LoadingRegion";

import { Skeleton, SkeletonStack } from "../../../shared/components/Skeleton";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { DateTime } from "luxon";
import {
  AnalyticsSummary,
  type PeriodReport,
} from "../../../features/analytics";
import { DayStrip, ProgressLegend } from "../../../features/calendar";
import { dateLabel } from "../../../shared/utils/dateUtils";
import { errorMessage } from "../../../shared/api/apiClient";
export function ProgressPanel({
  report,
  reportFrom,
  reportTo,
  period,
  setPeriod,
  periodDate,
  setPeriodDate,
  selectedReportDate,
  date,
  onDay,
}: {
  report: { data?: PeriodReport; error: unknown; isPending: boolean };
  reportFrom: string;
  reportTo: string;
  period: "week" | "month";
  setPeriod: (value: "week" | "month") => void;
  periodDate: string;
  setPeriodDate: (value: string) => void;
  selectedReportDate?: string;
  date: string;
  onDay: (date: string) => void;
}) {
  const periodStart = DateTime.fromISO(periodDate).startOf(period);
  return (
    <section className={cx("report-card")}>
      <div className={cx("list-heading")}>
        <div>
          <h2>
            {dateLabel(reportFrom, period === "week" ? "MMM d" : "MMMM yyyy")}
            {period === "week"
              ? ` – ${dateLabel(DateTime.fromISO(reportTo).minus({ days: 1 }).toISODate()!, "MMM d, yyyy")}`
              : ""}
          </h2>
          <p className={cx("muted")}>
            All tasks included. Select a day to see its details.
          </p>
        </div>
        <div className={cx("report-controls")}>
          <Input
            type="date"
            aria-label="Report date"
            value={periodDate}
            onChange={(e) => {
              if (e.target.value) setPeriodDate(e.target.value);
            }}
          />
          <Button
            aria-label="Previous period"
            onClick={() =>
              setPeriodDate(
                periodStart
                  .minus(period === "week" ? { weeks: 1 } : { months: 1 })
                  .toISODate()!,
              )
            }
          >
            ←
          </Button>
          <Button onClick={() => setPeriodDate(date)}>Today</Button>
          <Button
            aria-label="Next period"
            onClick={() =>
              setPeriodDate(
                periodStart
                  .plus(period === "week" ? { weeks: 1 } : { months: 1 })
                  .toISODate()!,
              )
            }
          >
            →
          </Button>
          <Select
            aria-label="Progress period"
            value={period}
            onChange={(e) => setPeriod(e.target.value as "week" | "month")}
          >
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </Select>
        </div>
      </div>
      {report.data && (
        <AnalyticsSummary report={report.data} onDay={(date) => onDay(date)} />
      )}
      {report.error ? (
        <Alert tone="error">{errorMessage(report.error)}</Alert>
      ) : report.isPending ? (
        <div>
          <LoadingRegion label="Loading progress…" layout="block">
            <SkeletonStack gap="md">
              <span className={styles["report-metrics-skeleton"]}>
                {Array.from({ length: 5 }, (_, index) => (
                  <SkeletonStack key={index}>
                    <Skeleton width="70%" height={12} />
                    {index === 0 ? (
                      <Skeleton width={72} height={72} variant="circle" />
                    ) : (
                      <Skeleton width="60%" height={28} />
                    )}
                    <Skeleton width="90%" height={12} />
                  </SkeletonStack>
                ))}
              </span>
              <Skeleton width="100%" height={76} />
              <Skeleton width="100%" height={160} />
              <Skeleton width="100%" height={160} />
              <span className={styles["report-days-skeleton"]}>
                {Array.from(
                  {
                    length:
                      period === "week" ? 7 : (periodStart.daysInMonth ?? 31),
                  },
                  (_, index) => (
                    <SkeletonStack key={index}>
                      <Skeleton width="80%" height={12} />
                      <Skeleton width={48} height={48} variant="circle" />
                      <Skeleton width="70%" height={12} />
                    </SkeletonStack>
                  ),
                )}
              </span>
            </SkeletonStack>
          </LoadingRegion>
        </div>
      ) : (
        <div className={cx(`report-days ${period}`)}>
          <DayStrip
            selectedDate={selectedReportDate}
            month={period === "month"}
            days={report.data?.days || []}
            onOpen={(date) => onDay(date)}
          />
        </div>
      )}
      <ProgressLegend />
    </section>
  );
}
