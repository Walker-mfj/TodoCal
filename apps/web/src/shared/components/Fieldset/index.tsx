import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

export function Fieldset({
  className,
  ...props
}: ComponentPropsWithRef<"fieldset">) {
  const classes = joinClasses("control", styles["fieldset"], className);
  return <fieldset {...props} className={classes} />;
}
