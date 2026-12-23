import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import type {
  ComponentPropsWithRef,
  MouseEvent,
  ReactElement,
  ReactNode,
} from "react";
import { LoadingIndicator } from "../LoadingIndicator";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

export type ButtonProps = Omit<
  ComponentPropsWithRef<"button">,
  "aria-busy" | "color" | "onClick"
> & {
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void | Promise<unknown>;
  color?: "default" | "primary" | "danger";
  variant?: "outlined" | "dashed" | "solid" | "filled" | "text";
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
}: ButtonProps) {
  const classes = joinClasses(
    "control",
    styles["button"],
    variant === "text" && "text-button",
    className,
  );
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

type IconButtonProps = Omit<ButtonProps, "children" | "icon" | "variant"> & {
  "aria-label": string;
  icon: ReactElement;
};

export function IconButton({ className, ...props }: IconButtonProps) {
  return (
    <Button
      type="button"
      {...props}
      variant="text"
      className={joinClasses("icon-button", className)}
    />
  );
}
