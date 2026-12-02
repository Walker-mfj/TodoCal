import type { ComponentPropsWithRef } from "react";
import styles from "./checkbox.module.css";

type Props = Omit<ComponentPropsWithRef<"input">, "type">;

export function Checkbox({ className, ...props }: Props) {
  const classes = ["control", styles.checkbox, className]
    .filter(Boolean)
    .join(" ");
  return <input {...props} type="checkbox" className={classes} />;
}
