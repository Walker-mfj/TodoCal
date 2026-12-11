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
  if (page === "calendar" || page === "progress")
    return <header className={cx("calendar-date")}>{dateLine}</header>;
  return (
    <header className={cx("workspace-heading")}>
      <div>
        {dateLine}
        <h1>
          {page === "tasks"
            ? "One thing at a time."
            : page === "groups"
              ? "A place for every plan."
              : "Make yourself at home."}
        </h1>
        <p className={cx("muted")}>Your plans, at your own pace.</p>
      </div>
      <span className={cx("workspace-label")}>TODOCAL</span>
    </header>
  );
}
