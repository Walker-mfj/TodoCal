import type { ComponentPropsWithRef, CSSProperties } from "react";
import { progressLevel } from "@digitalhome/utils/progress";
import { bindStyles, joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

const cx = bindStyles(styles);

type Props = Omit<ComponentPropsWithRef<"span">, "children"> & {
  value: number | null;
  /** Unrounded percentage used only to choose the color band. */
  ratio?: number | null;
  size?: "small" | "medium" | "large";
  completionLabel?: string;
};

export function Ring({
  value,
  ratio = value,
  size = "medium",
  completionLabel,
  className,
  style,
  ...props
}: Props) {
  return (
    <span
      {...props}
      className={joinClasses(
        cx(`progress-ring ${progressLevel(ratio)}`),
        size === "small" && "small",
        className,
      )}
      data-ring-size={size}
      style={
        { ...style, "--progress": `${(value ?? 0) * 3.6}deg` } as CSSProperties
      }
    >
      <span>{value === null ? "—" : `${value}%`}</span>
      {value === 100 && completionLabel && (
        <i className={cx("ring-check")} aria-label={completionLabel}>
          ✓
        </i>
      )}
    </span>
  );
}
