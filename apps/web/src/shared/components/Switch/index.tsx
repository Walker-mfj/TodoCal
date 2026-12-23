import type { ComponentPropsWithRef } from "react";
import { Button } from "../Button";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type Props = Omit<
  ComponentPropsWithRef<"button">,
  "type" | "role" | "aria-checked" | "children" | "onClick" | "color"
> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

export function Switch({
  checked,
  onCheckedChange,
  className,
  ...props
}: Props) {
  const classes = joinClasses(styles["switch"], className);
  return (
    <Button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      className={classes}
      onClick={() => onCheckedChange(!checked)}
    >
      <span aria-hidden="true" className={styles["thumb"]} />
    </Button>
  );
}
