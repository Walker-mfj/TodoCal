import type { ReactNode } from "react";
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
