"use client";
import {
  CardHeading,
  ContentCard,
} from "../../../shared/components/ContentCard";
import { Alert } from "../../../shared/components/Alert";
import { Input } from "../../../shared/components/Input";
import { Select } from "../../../shared/components/Select";
import { Button } from "../../../shared/components/Button";
import { LoadingRegion } from "../../../shared/components/LoadingRegion";

import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { DateTime } from "luxon";
import {
  AnalyticsSummary,
  AnalyticsSummarySkeleton,
  type PeriodReport,
} from "../../../features/analytics";
import {
  DayStrip,
  DayStripSkeleton,
  ProgressLegend,
} from "../../../features/calendar";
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
  report: {
    data?: PeriodReport | undefined;
    error: unknown;
    isPending: boolean;
  };
  reportFrom: string;
  reportTo: string;
  period: "week" | "month";
  setPeriod: (value: "week" | "month") => void;
  periodDate: string;
  setPeriodDate: (value: string) => void;
  selectedReportDate?: string | undefined;
  date: string;
  onDay: (date: string) => void;
}) {
  const periodStart = DateTime.fromISO(periodDate).startOf(period);
  return (
    <ContentCard layout="panel" className={cx("report-card")}>
      <CardHeading>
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
      </CardHeading>
      {report.data && (
        <AnalyticsSummary
          selectedDate={selectedReportDate}
          report={report.data}
          onDay={(date) => onDay(date)}
        />
      )}
      {report.error ? (
        <Alert tone="error">{errorMessage(report.error)}</Alert>
      ) : report.isPending && !report.data ? (
        <div>
          <LoadingRegion label="Loading progress…" layout="block">
            <AnalyticsSummarySkeleton />
            <span className={cx(`report-days ${period}`)}>
              <DayStripSkeleton
                firstDate={reportFrom}
                dayCount={
                  DateTime.fromISO(reportTo).diff(
                    DateTime.fromISO(reportFrom),
                    "days",
                  ).days
                }
                month={period === "month"}
              />
            </span>
          </LoadingRegion>
        </div>
      ) : (
        <div className={cx(`report-days ${period}`)}>
          <DayStrip
            today={date}
            selectedDate={selectedReportDate}
            month={period === "month"}
            days={report.data?.days || []}
            onOpen={(date) => onDay(date)}
          />
        </div>
      )}
      <ProgressLegend />
    </ContentCard>
  );
}
