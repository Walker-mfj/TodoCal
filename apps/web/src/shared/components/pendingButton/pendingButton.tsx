import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { LoadingIndicator } from "../loadingIndicator/loadingIndicator";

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
  ...props
}: Props) {
  return (
    <button
      {...props}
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
