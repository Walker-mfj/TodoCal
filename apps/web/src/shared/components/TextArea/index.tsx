import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type Props = ComponentPropsWithRef<"textarea">;

export function TextArea({ className, ...props }: Props) {
  const classes = joinClasses("control", styles["text-area"], className);
  return <textarea {...props} className={classes} />;
}
