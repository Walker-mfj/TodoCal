import type { ComponentPropsWithRef } from "react";
import styles from "./index.module.css";

type Props = ComponentPropsWithRef<"input">;

export function Input({ className, ...props }: Props) {
  const classes = ["control", styles["input"], className]
    .filter(Boolean)
    .join(" ");
  return <input {...props} className={classes} />;
}
