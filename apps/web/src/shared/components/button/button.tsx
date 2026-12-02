import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { LoadingIndicator } from "../loadingIndicator/loadingIndicator";
import styles from "./button.module.css";

type Props = Omit<ComponentPropsWithoutRef<"button">, "aria-busy" | "color"> & {
  color?: "default" | "primary" | "danger";
  variant?: "outlined" | "dashed" | "solid" | "filled";
  loading?: boolean;
  icon?: ReactNode;
  spinnerSize?: number;
};

export function Button({
  loading,
  color = "default",
  variant = "outlined",
  icon,
  spinnerSize,
  disabled,
  children,
  className,
  ...props
}: Props) {
  const classes = ["control", styles.button, className]
    .filter(Boolean)
    .join(" ");
  const hasLoadingContent = loading !== undefined || icon !== undefined;
  return (
    <button
      {...props}
      className={classes}
      data-button-color={color}
      data-button-variant={variant}
      disabled={disabled || loading}
      aria-busy={Boolean(loading)}
      data-pending-control={hasLoadingContent ? "true" : undefined}
    >
      {hasLoadingContent ? (
        <span data-button-content="true">
          {loading ? <LoadingIndicator size={spinnerSize} /> : icon}
          {children != null && <span>{children}</span>}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
