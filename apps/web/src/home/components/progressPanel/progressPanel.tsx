"use client";
import { Button } from "../../../shared/components/button/button";
import { LoadingRegion } from "../../../shared/components/loadingRegion/loadingRegion";

import { Skeleton } from "../../../shared/components/skeleton/skeleton";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./progressPanel.module.css";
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
          <input
            type="date"
            aria-label="Report date"
            value={periodDate}
            onChange={(e) => {
              if (e.target.value) setPeriodDate(e.target.value);
            }}
            className={cx("", true)}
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
            className={cx("", true)}
          >
            ←
          </Button>
          <Button onClick={() => setPeriodDate(date)} className={cx("", true)}>
            Today
          </Button>
          <Button
            aria-label="Next period"
            onClick={() =>
              setPeriodDate(
                periodStart
                  .plus(period === "week" ? { weeks: 1 } : { months: 1 })
                  .toISODate()!,
              )
            }
            className={cx("", true)}
          >
            →
          </Button>
          <span className={cx("select-wrap")}>
            <select
              aria-label="Progress period"
              value={period}
              onChange={(e) => setPeriod(e.target.value as "week" | "month")}
              className={cx("", true)}
            >
              <option value="week">Weekly</option>
              <option value="month">Monthly</option>
            </select>
          </span>
        </div>
      </div>
      {report.data && (
        <AnalyticsSummary report={report.data} onDay={(date) => onDay(date)} />
      )}
      {report.error ? (
        <p className={cx("error")}>{errorMessage(report.error)}</p>
      ) : report.isPending ? (
        <div>
          <LoadingRegion label="Loading progress…">
            <Skeleton width={80} height={80} variant="circle" />
            <Skeleton width="70%" height={24} />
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
