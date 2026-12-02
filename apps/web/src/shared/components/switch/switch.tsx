import type { ComponentPropsWithRef } from "react";
import { Button } from "../button/button";
import styles from "./switch.module.css";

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
  const classes = [styles.switch, className].filter(Boolean).join(" ");
  return (
    <Button
      {...props}
      type="button"
      role="switch"
      aria-checked={checked}
      className={classes}
      onClick={() => onCheckedChange(!checked)}
    >
      <span aria-hidden="true" className={styles.thumb} />
    </Button>
  );
}
