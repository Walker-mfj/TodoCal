import type { ComponentPropsWithRef } from "react";
import styles from "./textArea.module.css";

type Props = ComponentPropsWithRef<"textarea">;

export function TextArea({ className, ...props }: Props) {
  const classes = ["control", styles["text-area"], className]
    .filter(Boolean)
    .join(" ");
  return <textarea {...props} className={classes} />;
}
