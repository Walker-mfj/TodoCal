import { handleBackgroundTask } from "../../utils/handleBackgroundTask";
import type { ComponentPropsWithRef, MouseEvent, ReactNode } from "react";
import { LoadingIndicator } from "../LoadingIndicator";
import styles from "./index.module.css";

type Props = Omit<
  ComponentPropsWithRef<"button">,
  "aria-busy" | "color" | "onClick"
> & {
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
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
  onClick,
  disabled,
  children,
  className,
  ...props
}: Props) {
  const classes = ["control", styles["button"], className]
    .filter(Boolean)
    .join(" ");
  const hasLoadingContent = loading !== undefined || icon !== undefined;
  return (
    <button
      {...props}
      onClick={onClick && ((event) => handleBackgroundTask(onClick(event)))}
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
