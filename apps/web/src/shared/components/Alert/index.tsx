import { AlertCircle, AlertTriangle, CheckCircle, Info } from "lucide-react";
import { createElement, type ComponentPropsWithRef } from "react";
import styles from "./index.module.css";

type Tone = "info" | "warning" | "error" | "success";
type NativeProps =
  | (ComponentPropsWithRef<"p"> & { as?: "p" })
  | (ComponentPropsWithRef<"div"> & { as: "div" })
  | (ComponentPropsWithRef<"span"> & { as: "span" });

type Props = NativeProps & {
  tone?: Tone;
  variant?: "surface" | "field" | "plain";
  showIcon?: boolean;
};

const icons = {
  info: Info,
  warning: AlertTriangle,
  error: AlertCircle,
  success: CheckCircle,
};

export function Alert({
  as = "p",
  tone = "info",
  variant = "surface",
  showIcon = false,
  className,
  children,
  ...props
}: Props) {
  const Icon = icons[tone];
  const classes = [
    variant !== "plain" && (tone === "error" ? "error" : "notice"),
    variant !== "plain" && styles["surface"],
    variant !== "plain" && styles[tone],
    variant === "field" && "field-error",
    variant === "field" && styles["field"],
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const content = showIcon ? (
    <>
      <Icon size={14} className={styles["icon"]} aria-hidden="true" />
      {children}
    </>
  ) : (
    children
  );
  return createElement(
    as,
    { ...props, className: classes || undefined },
    content,
  );
}
