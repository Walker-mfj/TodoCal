"use client";
import { Button } from "../../../../shared/components/Button";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import { Skeleton } from "../../../../shared/components/Skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { DateTime } from "luxon";
import { supportedBrowserTimezone } from "../../../../shared/utils/timezone";
import { dateLabel } from "../../../../shared/utils/dateUtils";
import {
  progressLevel,
  completionRatio,
} from "../../../../shared/utils/progress";
import { type Day } from "../../../../shared/api/domainTypes";
import { Ring } from "../../../../shared/components/ProgressRing";
export function DailyProgress({
  day,
  onOpen,
  error,
  compact = false,
}: {
  day?: Day | undefined;
  error?: unknown;
  compact?: boolean;
  onOpen: (date: string) => void;
}) {
  if (!day && error)
    return <section role="alert">Unable to load today’s progress.</section>;
  if (!day)
    return (
      <section
        className={cx(compact ? "progress-hero compact" : "progress-hero")}
      >
        <LoadingRegion label="Loading today’s progress…" layout="block">
          <span className={styles["progress-skeleton"]}>
            <Skeleton
              width="var(--progress-hero-ring-size)"
              height="var(--progress-hero-ring-size)"
              variant="circle"
            />
            <span className={styles["progress-skeleton-copy"]}>
              <Skeleton width="105px" height={9} />
              {!compact && (
                <span className={styles["progress-skeleton-title"]}>
                  <Skeleton width="240px" height={17} />
                </span>
              )}
              <Skeleton width="260px" height={12} />
            </span>
            <Skeleton width={64} height={12} />
          </span>
        </LoadingRegion>
      </section>
    );
  const title =
    day.percentage === 100
      ? "You made room. You made it happen."
      : day.completed > 0
        ? "Look at you, making progress."
        : "A fresh start, at your own pace.";
  return (
    <section
      className={cx(
        `progress-hero ${compact ? "compact" : ""} ${progressLevel(completionRatio(day))}`,
      )}
    >
      <Ring
        value={day.percentage}
        ratio={completionRatio(day)}
        completionLabel="Plan complete"
        size={compact ? "small" : "medium"}
      />
      <div>
        <p className={cx("eyebrow")}>
          TODAY · {dateLabel(day.date, "EEE, MMM d")}
        </p>
        {!compact && <h2>{title}</h2>}
        <p>
          {day.planned
            ? `${day.completed} of ${day.planned} tasks complete. ${day.percentage === 100 ? "Enjoy a well-earned pause." : "Every small step counts."}`
            : "No tasks planned yet. Start with one thing that matters."}
        </p>
      </div>
      <Button onClick={() => onOpen(day.date)}>
        View day <span aria-hidden="true">↗</span>
      </Button>
    </section>
  );
}
export function ProgressLegend() {
  return (
    <div className={cx("progress-legend")} aria-label="Completion levels">
      {[
        ["zero", "0%"],
        ["starting", ">0–<50%"],
        ["building", "50–<80%"],
        ["strong", "80–<100%"],
        ["complete", "100%"],
        ["empty", "No plan / future"],
      ].map(([level, label]) => (
        <span key={level}>
          <i className={cx(level)} />
          {label}
        </span>
      ))}
    </div>
  );
}
function MonthHeading({ firstDate }: { firstDate?: string | undefined }) {
  return (
    <>
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
        <span key={day} className={cx("weekday-heading")}>
          {day}
        </span>
      ))}
      {firstDate &&
        Array.from(
          { length: DateTime.fromISO(firstDate).weekday - 1 },
          (_, index) => <span key={`blank-${index}`} aria-hidden="true" />,
        )}
    </>
  );
}

export function DayStripSkeleton({
  firstDate,
  dayCount,
  month,
}: {
  firstDate: string;
  dayCount: number;
  month: boolean;
}) {
  return (
    <span className={cx("day-strip")} aria-hidden="true">
      {month && <MonthHeading firstDate={firstDate} />}
      {Array.from({ length: dayCount }, (_, index) => (
        <span className={cx("day-progress day-progress-skeleton")} key={index}>
          <Skeleton width="32px" height={11} />
          <Skeleton
            width="var(--day-progress-ring-size)"
            height="var(--day-progress-ring-size)"
            variant="circle"
          />
          <Skeleton width="30px" height={9} />
        </span>
      ))}
    </span>
  );
}

export function DayStrip({
  days,
  onOpen,
  month = false,
  selectedDate,
  today,
}: {
  days: Day[];
  month?: boolean;
  selectedDate?: string | undefined;
  today?: string;
  onOpen: (date: string) => void;
}) {
  return (
    <div className={cx("day-strip")}>
      {month && <MonthHeading firstDate={days[0]?.date} />}
      {days.map((d) => {
        const zone = d.finalized ? null : supportedBrowserTimezone(d.timezone);
        const currentDate = zone
          ? DateTime.now().setZone(zone).toISODate()
          : null;
        return (
          <Button
            key={d.date}
            className={cx(`day-progress ${progressLevel(completionRatio(d))}`)}
            aria-current={today === d.date ? "date" : undefined}
            aria-pressed={selectedDate === d.date}
            onClick={() => onOpen(d.date)}
            title={dateLabel(d.date)}
          >
            <span>
              {dateLabel(d.date, "EEE d")}{" "}
              {today === d.date && (
                <span className={cx("today-label")}>Today</span>
              )}
            </span>
            <Ring
              value={d.percentage}
              ratio={completionRatio(d)}
              completionLabel="Plan complete"
              size="small"
            />
            <small>
              {currentDate && d.date > currentDate
                ? "Upcoming"
                : d.percentage === 100
                  ? "Plan complete"
                  : d.planned
                    ? `${d.completed}/${d.planned}`
                    : "No plan"}
            </small>
            {!d.finalized && !zone && (
              <small>
                Update your browser to compare dates in {d.timezone}.
              </small>
            )}
          </Button>
        );
      })}
    </div>
  );
}
