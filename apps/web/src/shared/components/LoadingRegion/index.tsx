import type { ReactNode } from "react";
import { Skeleton, SkeletonStack } from "../Skeleton";
import a11y from "../../styles/uiPrimitives.module.css";
import styles from "./index.module.css";
// Keep the announcement outside the busy subtree so assistive technology can announce it now.
export function LoadingRegion({
  label,
  children,
  layout = "inline",
}: {
  label: string;
  children: ReactNode;
  layout?: "inline" | "block";
}) {
  return (
    <span className={layout === "block" ? styles["block"] : undefined}>
      <span
        aria-busy="true"
        className={layout === "block" ? styles["block"] : undefined}
      >
        {children}
      </span>
      <span role="status" className={a11y["sr-only"]}>
        {label}
      </span>
    </span>
  );
}

export function LoadingSummary({ label }: { label: string }) {
  return (
    <LoadingRegion label={label} layout="block">
      <SkeletonStack>
        <Skeleton width="70%" height={20} />
        <Skeleton width="95%" height={14} />
      </SkeletonStack>
    </LoadingRegion>
  );
}
