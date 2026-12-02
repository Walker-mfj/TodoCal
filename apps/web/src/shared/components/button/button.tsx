import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { LoadingIndicator } from "../loadingIndicator/loadingIndicator";
import { bindStyles } from "../../utils/classNames";

const cx = bindStyles();

type Props = Omit<ComponentPropsWithoutRef<"button">, "aria-busy" | "color"> & {
  color?: "neutral" | "primary" | "danger";
  variant?: "outlined" | "dashed" | "solid" | "filled";
  loading?: boolean;
  icon?: ReactNode;
  spinnerSize?: number;
};

export function Button({
  loading,
  color = "neutral",
  variant = "outlined",
  icon,
  spinnerSize,
  disabled,
  children,
  className,
  ...props
}: Props) {
  const classes = [cx("", true), className].filter(Boolean).join(" ");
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
