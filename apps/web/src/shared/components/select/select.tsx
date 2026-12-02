import type { ComponentPropsWithRef } from "react";
import styles from "./select.module.css";

type Props = ComponentPropsWithRef<"select"> & {
  wrapperClassName?: string;
};

export function Select({ className, wrapperClassName, ...props }: Props) {
  const classes = ["control", styles.select, className]
    .filter(Boolean)
    .join(" ");
  const wrapperStyle = styles["select-wrap"];
  const wrapperClasses = ["select-wrap", wrapperStyle, wrapperClassName]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={wrapperClasses} data-select-wrapper="true">
      <select {...props} className={classes} />
    </span>
  );
}
