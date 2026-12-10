import {
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  Info,
  type LucideIcon,
} from "lucide-react";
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
  icon?: LucideIcon;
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
  icon,
  className,
  children,
  ...props
}: Props) {
  const Icon = icon ?? (showIcon ? icons[tone] : undefined);
  const Body = as === "div" ? "div" : "span";
  const classes = [
    variant !== "plain" && (tone === "error" ? "error" : "notice"),
    variant !== "plain" && styles["surface"],
    variant !== "plain" && styles[tone],
    variant === "field" && "field-error",
    variant === "field" && styles["field"],
    Icon && styles["with-icon"],
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const content = Icon ? (
    <>
      <Icon size={14} className={styles["icon"]} aria-hidden="true" />
      <Body>{children}</Body>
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
