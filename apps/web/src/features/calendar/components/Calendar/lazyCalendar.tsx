"use client";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";
import { Skeleton } from "../../../../shared/components/Skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import dynamic from "next/dynamic";
import styles from "./index.module.css";
const cx = bindStyles(styles);

export const Calendar = dynamic(() => import("./index"), {
  ssr: false,
  loading: () => (
    <div className={cx("calendar-wrap calendar-skeleton")}>
      <LoadingRegion label="Loading calendar…" layout="block">
        <span className={styles["calendar-skeleton-content"]}>
          <span className={styles["calendar-skeleton-toolbar"]}>
            <Skeleton width={130} height={27} />
            <Skeleton width={120} height={16} />
            <Skeleton width={120} height={27} />
          </span>
          <span className={styles["calendar-skeleton-grid"]} aria-hidden="true">
            <span />
            {Array.from({ length: 7 }, (_, index) => (
              <span
                className={styles["calendar-skeleton-day-heading"]}
                key={`heading-${index}`}
              >
                <Skeleton width={44} height={10} />
                <Skeleton width={48} height={10} />
              </span>
            ))}
            <span className={styles["calendar-skeleton-all-day"]}>
              <Skeleton width={30} height={9} />
            </span>
            {Array.from({ length: 7 }, (_, index) => (
              <span
                className={styles["calendar-skeleton-all-day"]}
                key={`all-day-${index}`}
              />
            ))}
            <span className={styles["calendar-skeleton-axis"]}>
              {Array.from({ length: 24 }, (_, index) => (
                <Skeleton key={index} width={24} height={9} />
              ))}
            </span>
            {Array.from({ length: 7 }, (_, index) => (
              <span
                className={styles["calendar-skeleton-time-column"]}
                key={`time-${index}`}
              />
            ))}
          </span>
        </span>
      </LoadingRegion>
    </div>
  ),
});
