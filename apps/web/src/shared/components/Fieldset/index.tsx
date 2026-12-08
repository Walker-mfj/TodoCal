import type { ComponentPropsWithRef } from "react";
import styles from "./index.module.css";

export function Fieldset({
  className,
  ...props
}: ComponentPropsWithRef<"fieldset">) {
  const classes = ["control", styles["fieldset"], className]
    .filter(Boolean)
    .join(" ");
  return <fieldset {...props} className={classes} />;
}
