"use client";
import { Button } from "../../../../shared/components/Button";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { DateTime } from "luxon";
import {
  ChartNoAxesCombined,
  ListChecks,
  Clock3,
  CalendarCheck,
  Timer,
} from "lucide-react";
import { supportedBrowserTimezone } from "../../../../shared/utils/timezone";
import type { components } from "../../../../shared/api/apiTypes.generated";
import {
  completionRatio,
  progressLevel,
} from "../../../../shared/utils/progress";
import { dateLabel } from "../../../../shared/utils/dateUtils";
import { Ring } from "../../../../shared/components/ProgressRing";
import { Skeleton } from "../../../../shared/components/Skeleton";
export type PeriodReport = components["schemas"]["PeriodReport"];
export type AnalyticsDay = components["schemas"]["AnalyticsDay"];
export function duration(seconds: number) {
  const mins = Math.floor(Math.abs(seconds) / 60);
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
export function AnalyticsSummarySkeleton() {
  return (
    <>
      <span className={cx("analytics-metrics")} aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <span
            className={cx(
              index === 0 ? "metric plan-metric" : "metric metric-placeholder",
            )}
            key={index}
          >
            {index !== 0 && <Skeleton width={18} height={18} />}
            <Skeleton width="70%" height={14} />
            {index === 0 ? (
              <Skeleton width={96} height={96} variant="circle" />
            ) : (
              <Skeleton width={38} height={28} />
            )}
            <Skeleton width="90%" height={12} />
          </span>
        ))}
      </span>
      <span className={cx("period-comparison skeleton-section")}>
        <Skeleton width="45%" height={16} />
        <Skeleton width="70%" height={12} />
      </span>
      <span className={cx("daily-chart skeleton-section")}>
        <Skeleton width="180px" height={16} />
        <Skeleton height={160} />
      </span>
    </>
  );
}
export function AnalyticsSummary({
  report,
  selectedDate,
  onDay,
}: {
  report: PeriodReport;
  selectedDate?: string | undefined;
  onDay: (date: string) => void;
}) {
  const zone = supportedBrowserTimezone(report.timezone);
  const m = report.metrics,
    c = report.comparison;
  const planRatio = completionRatio(m);
  const roundedFocusSeconds = Math.round(m.focusSeconds);
  const unavailable = "Time unavailable — update your browser";
  const start = DateTime.fromISO(c.from, { zone: zone || "UTC" });
  const end = DateTime.fromISO(c.through, { zone: zone || "UTC" });
  const range = zone
    ? `${start.toFormat(start.year === end.year ? "MMM d" : "MMM d, yyyy")}–${end.toFormat(start.hasSame(end, "month") ? "d, yyyy" : "MMM d, yyyy")} · ${end.toFormat("HH:mm")}`
    : unavailable;
  const cutoff = zone
    ? DateTime.fromISO(report.through, { zone }).toFormat("MMM d, yyyy · HH:mm")
    : unavailable;
  return (
    <>
      <div className={cx("analytics-metrics")}>
        <article
          className={cx(`metric plan-metric ${progressLevel(planRatio)}`)}
        >
          <span>Plan completion</span>
          <Ring
            size="large"
            completionLabel="Plan complete"
            value={m.percentage}
            ratio={planRatio}
          />
          <small>
            {m.completed}/{m.planned} planned occurrences
            <br />
            By scheduled date
          </small>
        </article>
        <article className={cx("metric stat-metric tasks-metric")}>
          <ListChecks size={18} aria-hidden="true" />
          <span>Completed tasks</span>
          <strong>{m.completedTasks}</strong>
          <small>By completion date · includes unscheduled</small>
        </article>
        <article className={cx("metric stat-metric focus-metric")}>
          <Clock3 size={18} aria-hidden="true" />
          <span>Focus time</span>
          <strong>
            {roundedFocusSeconds < 60
              ? `${roundedFocusSeconds}s`
              : roundedFocusSeconds < 3600
                ? `${Math.floor(roundedFocusSeconds / 60)}m`
                : duration(roundedFocusSeconds)}
          </strong>
          <small>
            {m.focusSeconds === 0
              ? "No focus sessions yet"
              : "Actual running time"}
          </small>
        </article>
        <article className={cx("metric stat-metric plans-metric")}>
          <CalendarCheck size={18} aria-hidden="true" />
          <span>Completed plans</span>
          <strong>
            {m.completeDays}/{m.plannedDays}
          </strong>
          <small>Days with planned tasks</small>
        </article>
        <article className={cx("metric stat-metric pomodoros-metric")}>
          <Timer size={18} aria-hidden="true" />
          <span>Pomodoros</span>
          <strong>{m.pomodoros}</strong>
          <small>Full focus sessions</small>
        </article>
      </div>
      <div className={cx("period-comparison")}>
        <ChartNoAxesCombined
          className={cx("comparison-icon")}
          size={18}
          aria-hidden="true"
        />
        <div>
          {c.percentagePointChange === null && c.focusSecondsChange === null ? (
            <span>Not enough data to compare periods.</span>
          ) : (
            <div className={cx("comparison-changes")}>
              <span>
                {c.percentagePointChange === null ? (
                  "Not enough data to compare completion."
                ) : (
                  <>
                    <b>
                      {c.percentagePointChange >= 0 ? "+" : ""}
                      {c.percentagePointChange.toFixed(1)}
                    </b>{" "}
                    percentage points in plan completion
                  </>
                )}
              </span>
              <span>
                {c.focusSecondsChange === null ? (
                  "Not enough data to compare focus time."
                ) : (
                  <>
                    <b>
                      {c.focusSecondsChange >= 0 ? "+" : "−"}
                      {duration(c.focusSecondsChange)}
                    </b>{" "}
                    focus time
                  </>
                )}
              </span>
            </div>
          )}
          <small>
            <span>Comparison period: {range}</span>
            <span>
              Data through {cutoff} ({report.timezone.replaceAll("_", " ")})
            </span>
          </small>
        </div>
      </div>
      <DailyFocusChart
        selectedDate={selectedDate}
        days={report.days}
        onDay={onDay}
      />
    </>
  );
}
function DailyFocusChart({
  days,
  selectedDate,
  onDay,
}: {
  days: AnalyticsDay[];
  selectedDate?: string | undefined;
  onDay: (date: string) => void;
}) {
  const activeDays = days.filter((day) => day.focusSeconds > 0);
  const peak = Math.max(0, ...activeDays.map((day) => day.focusSeconds));
  const unit = peak < 60 ? "s" : "m";
  const secondsPerUnit = unit === "s" ? 1 : 60;
  const halfPeak = peak / secondsPerUnit / 2;
  const step =
    [1, 2, 5, 10, 15, 30, 60].find((tick) => tick >= halfPeak) ??
    Math.ceil(halfPeak / 60) * 60;
  const ceilingSeconds = 2 * step * secondsPerUnit;
  return (
    <section className={cx("daily-chart")} aria-label="Daily focus chart">
      <h3>Daily focus time</h3>
      {activeDays.length === 0 ? (
        <p className={cx("muted")}>
          No focus sessions yet. Task progress counts in full without a timer.
        </p>
      ) : (
        <div className={cx("chart-layout")}>
          <div className={cx("chart-axis")}>
            <span>
              {step * 2}
              {unit}
            </span>
            <span>
              {step}
              {unit}
            </span>
            <span>0{unit}</span>
          </div>
          <div className={cx("chart-columns")}>
            {days.map((d) => {
              const seconds = Math.round(d.focusSeconds);
              const minutes = Math.floor(seconds / 60);
              const remainder = seconds % 60;
              const label =
                minutes === 0
                  ? `${seconds}s`
                  : remainder
                    ? `${minutes}m ${remainder}s`
                    : `${minutes}m`;
              const showLabel =
                d.focusSeconds > 0 &&
                (activeDays.length === 1 || d.date === selectedDate);
              return (
                <Button
                  key={d.date}
                  className={cx("chart-column focus")}
                  onClick={() => onDay(d.date)}
                >
                  <span className={cx("chart-track")}>
                    <i
                      style={{
                        height: `${(d.focusSeconds / ceilingSeconds) * 100}%`,
                      }}
                    >
                      {showLabel && (
                        <span className={cx("bar-label")}>{label}</span>
                      )}
                    </i>
                  </span>{" "}
                  <small>{dateLabel(d.date, "d")}</small>
                  <span className={cx("sr-only")}>
                    {" "}
                    {dateLabel(d.date, "MMMM yyyy")}
                    {showLabel ? ", focus time" : `, ${label} focus time`}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
export function DayFocusDetails({ day }: { day: AnalyticsDay }) {
  return (
    <section className={cx("day-focus")}>
      <h3>Focus · {duration(day.focusSeconds)}</h3>
      <small>Focus dates use {day.focusTimezone}.</small>
      <p>
        {day.completedTasks} completed tasks · {day.pomodoros} Pomodoros
      </p>
      {day.focusSessions.length === 0 ? (
        <p className={cx("muted")}>No focus sessions yet.</p>
      ) : (
        <ul>
          {day.focusSessions.map((s) => (
            <li key={s.id}>
              <strong>{s.taskTitle || "Free focus"}</strong>
              <span>
                {duration(s.focusSeconds)} · {s.pomodoros} Pomodoro
                {s.pomodoros === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
