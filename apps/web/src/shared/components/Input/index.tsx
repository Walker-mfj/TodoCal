import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type Props = ComponentPropsWithRef<"input">;

export function Input({ className, ...props }: Props) {
  const classes = joinClasses("control", styles["input"], className);
  return <input {...props} className={classes} />;
}
