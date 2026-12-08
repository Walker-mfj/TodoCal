"use client";
import { useState, type ComponentPropsWithRef, type ReactNode } from "react";
import styles from "./index.module.css";

type Props = Omit<ComponentPropsWithRef<"details">, "open"> & {
  summary: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  summaryClassName?: string;
};

export function Collapsible({
  summary,
  open,
  defaultOpen = false,
  onOpenChange,
  onToggle,
  summaryClassName,
  className,
  children,
  ...props
}: Props) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const expanded = open ?? uncontrolledOpen;
  const classes = [styles["summary"], summaryClassName]
    .filter(Boolean)
    .join(" ");
  return (
    <details
      {...props}
      className={className}
      open={expanded}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        onToggle?.(event);
        if (next === expanded) return;
        if (open === undefined) setUncontrolledOpen(next);
        else event.currentTarget.open = open;
        onOpenChange?.(next);
      }}
    >
      <summary className={classes}>{summary}</summary>
      {children}
    </details>
  );
}
