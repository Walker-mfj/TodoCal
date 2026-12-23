import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type Props = Omit<ComponentPropsWithRef<"input">, "type">;

export function Checkbox({ className, ...props }: Props) {
  const classes = joinClasses("control", styles["checkbox"], className);
  return <input {...props} type="checkbox" className={classes} />;
}
