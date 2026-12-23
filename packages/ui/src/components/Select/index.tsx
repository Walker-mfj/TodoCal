import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

type Props = ComponentPropsWithRef<"select"> & {
  /** Native children (such as a placeholder) precede these options. Values must be unique. */
  options?: readonly SelectOption[];
  wrapperClassName?: string;
};

export function Select({
  className,
  wrapperClassName,
  children,
  options,
  ...props
}: Props) {
  const classes = joinClasses("control", styles["select"], className);
  const wrapperStyle = styles["select-wrap"];
  const wrapperClasses = joinClasses(
    "select-wrap",
    wrapperStyle,
    wrapperClassName,
  );
  const dropdown = !props.multiple && !(props.size && props.size > 1);
  return (
    <span
      className={wrapperClasses}
      data-select-wrapper="true"
      data-select-dropdown={dropdown ? "true" : undefined}
    >
      <select {...props} className={classes}>
        {children}
        {options?.map(({ value, label, disabled }) => (
          <option key={value} value={value} disabled={disabled}>
            {label}
          </option>
        ))}
      </select>
    </span>
  );
}
