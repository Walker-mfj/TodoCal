import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { LoadingIndicator } from "../loadingIndicator/loadingIndicator";
import { bindStyles } from "../../utils/classNames";

const cx = bindStyles();

type Props = Omit<ComponentPropsWithoutRef<"button">, "aria-busy"> & {
  pending: boolean;
  icon?: ReactNode;
  spinnerSize?: number;
};

export function PendingButton({
  pending,
  icon,
  spinnerSize,
  disabled,
  children,
  className = cx("", true),
  ...props
}: Props) {
  return (
    <button
      {...props}
      className={className}
      disabled={disabled || pending}
      aria-busy={pending}
      data-pending-control="true"
    >
      <span data-button-content="true">
        {pending ? <LoadingIndicator size={spinnerSize} /> : icon}
        {children != null && <span>{children}</span>}
      </span>
    </button>
  );
}
