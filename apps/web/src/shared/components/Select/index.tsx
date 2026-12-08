import type { ComponentPropsWithRef } from "react";
import styles from "./index.module.css";

type Props = ComponentPropsWithRef<"select"> & {
  wrapperClassName?: string;
};

export function Select({ className, wrapperClassName, ...props }: Props) {
  const classes = ["control", styles["select"], className]
    .filter(Boolean)
    .join(" ");
  const wrapperStyle = styles["select-wrap"];
  const wrapperClasses = ["select-wrap", wrapperStyle, wrapperClassName]
    .filter(Boolean)
    .join(" ");
  const dropdown = !props.multiple && !(props.size && props.size > 1);
  return (
    <span
      className={wrapperClasses}
      data-select-wrapper="true"
      data-select-dropdown={dropdown ? "true" : undefined}
    >
      <select {...props} className={classes} />
    </span>
  );
}
