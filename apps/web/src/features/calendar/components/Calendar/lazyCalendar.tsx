"use client";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import dynamic from "next/dynamic";
import styles from "./index.module.css";
export const Calendar = dynamic(() => import("./index"), {
  ssr: false,
  loading: () => (
    <div className={styles["calendar-skeleton"]}>
      <LoadingRegion label="Loading calendar…" layout="block">
        <SkeletonStack>
          <Skeleton height={40} />
          <span className={styles["calendar-skeleton-grid"]}>
            {Array.from({ length: 42 }, (_, index) => (
              <Skeleton key={index} height={60} />
            ))}
          </span>
        </SkeletonStack>
      </LoadingRegion>
    </div>
  ),
});
