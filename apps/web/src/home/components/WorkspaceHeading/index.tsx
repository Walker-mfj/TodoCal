"use client";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { dateLabel } from "../../../shared/utils/dateUtils";
export function WorkspaceHeading({
  page,
  date,
  zone,
}: {
  page: string;
  date: string;
  zone: string;
}) {
  const dateLine = (
    <p className={cx("eyebrow")}>
      {dateLabel(date, "EEEE, MMMM d").toUpperCase()} · {zone}
    </p>
  );
  if (page === "calendar")
    return <header className={cx("calendar-date")}>{dateLine}</header>;
  return (
    <header className={cx("workspace-heading")}>
      <div>
        {dateLine}
        <h1>
          {page === "tasks"
            ? "One thing at a time."
            : page === "progress"
              ? "See how far you’ve come."
              : page === "groups"
                ? "A place for every plan."
                : "Make yourself at home."}
        </h1>
        <p className={cx("muted")}>
          {page === "progress"
            ? "Small steps add up. Explore each day of your week or month."
            : "Your plans, at your own pace."}
        </p>
      </div>
      <span className={cx("workspace-label")}>TODOCAL</span>
    </header>
  );
}
