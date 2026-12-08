import type { CSSProperties, ReactNode } from "react";
import styles from "./index.module.css";
export function Skeleton({
  width = "100%",
  height = 16,
  variant = "rect",
}: {
  width?: CSSProperties["width"];
  height?: CSSProperties["height"];
  variant?: "rect" | "circle";
}) {
  return (
    <span
      aria-hidden="true"
      className={styles[variant]}
      style={{ width, height }}
    />
  );
}

export function SkeletonStack({
  children,
  gap = "sm",
}: {
  children: ReactNode;
  gap?: "sm" | "md" | "lg";
}) {
  return (
    <span className={styles["stack"]} style={{ gap: `var(--space-${gap})` }}>
      {children}
    </span>
  );
}

export function SkeletonRow({ children }: { children: ReactNode }) {
  return <span className={styles["row"]}>{children}</span>;
}
