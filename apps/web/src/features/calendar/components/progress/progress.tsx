"use client";
import { Button } from "../../../../shared/components/button/button";
import { LoadingRegion } from "../../../../shared/components/loadingRegion/loadingRegion";

import { Skeleton } from "../../../../shared/components/skeleton/skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./progress.module.css";
const cx = bindStyles(styles);

import { DateTime } from "luxon";
import { supportedBrowserTimezone } from "../../../../shared/utils/timezone";
import { dateLabel } from "../../../../shared/utils/dateUtils";
import {
  progressLevel,
  completionRatio,
} from "../../../../shared/utils/progress";
import { type Day } from "../../../../shared/api/domainTypes";
import { Ring } from "../../../../shared/components/progressRing/progressRing";
export function DailyProgress({
  day,
  onOpen,
  error,
}: {
  day?: Day;
  error?: unknown;
  onOpen: (date: string) => void;
}) {
  if (!day && error)
    return <section role="alert">Unable to load today’s progress.</section>;
  if (!day)
    return (
      <section className={cx("progress-hero")}>
        <LoadingRegion label="Loading today’s progress…">
          <Skeleton width={80} height={80} variant="circle" />
          <Skeleton width="70%" height={24} />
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
      className={cx(`progress-hero ${progressLevel(completionRatio(day))}`)}
    >
      <Ring value={day.percentage} ratio={completionRatio(day)} />
      <div>
        <p className={cx("eyebrow")}>
          TODAY · {dateLabel(day.date, "EEE, MMM d")}
        </p>
        <h2>{title}</h2>
        <p>
          {day.planned
            ? `${day.completed} of ${day.planned} tasks complete. ${day.percentage === 100 ? "Enjoy a well-earned pause." : "Every small step counts."}`
            : "No tasks planned yet. Start with one thing that matters."}
        </p>
      </div>
      <Button onClick={() => onOpen(day.date)} className={cx("", true)}>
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
export function DayStrip({
  days,
  onOpen,
  month = false,
  selectedDate,
}: {
  days: Day[];
  month?: boolean;
  selectedDate?: string;
  onOpen: (date: string) => void;
}) {
  return (
    <div className={cx("day-strip")}>
      {month &&
        ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <span key={d} className={cx("weekday-heading")}>
            {d}
          </span>
        ))}
      {month &&
        days.length > 0 &&
        Array.from(
          { length: DateTime.fromISO(days[0].date).weekday - 1 },
          (_, i) => <span key={`blank-${i}`} aria-hidden="true" />,
        )}
      {days.map((d) => {
        const zone = d.finalized ? null : supportedBrowserTimezone(d.timezone);
        const currentDate = zone
          ? DateTime.now().setZone(zone).toISODate()
          : null;
        return (
          <Button
            key={d.date}
            className={cx(
              `day-progress ${progressLevel(completionRatio(d))}`,
              true,
            )}
            aria-pressed={selectedDate === d.date}
            onClick={() => onOpen(d.date)}
            title={dateLabel(d.date)}
          >
            <span>{dateLabel(d.date, "EEE d")}</span>
            <Ring value={d.percentage} ratio={completionRatio(d)} small />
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
