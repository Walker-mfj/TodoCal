import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { LoadingIndicator } from "../loadingIndicator/loadingIndicator";
import { bindStyles } from "../../utils/classNames";

const cx = bindStyles();

type Props = Omit<ComponentPropsWithoutRef<"button">, "aria-busy" | "color"> &
  (
    | { color?: "default" | "primary"; variant?: never }
    | { color: "danger"; variant?: "solid" }
  ) & {
    loading?: boolean;
    icon?: ReactNode;
    spinnerSize?: number;
  };

export function Button({
  loading,
  color = "default",
  variant,
  icon,
  spinnerSize,
  disabled,
  children,
  className,
  ...props
}: Props) {
  const colorClass =
    color === "default"
      ? ""
      : color === "danger" && variant === "solid"
        ? "danger-solid"
        : color;
  const classes = [cx(colorClass, true), className].filter(Boolean).join(" ");
  const hasLoadingContent = loading !== undefined || icon !== undefined;
  return (
    <button
      {...props}
      className={classes}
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
