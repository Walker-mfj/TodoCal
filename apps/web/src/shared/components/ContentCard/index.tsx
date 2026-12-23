import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type CardProps = ComponentPropsWithRef<"section"> & {
  layout?: "form" | "panel";
};

export function ContentCard({
  layout = "form",
  className,
  ...props
}: CardProps) {
  return (
    <section
      {...props}
      className={joinClasses(
        styles["card"],
        layout === "form" && "settings-card",
        layout === "form" && styles["form"],
        className,
      )}
    />
  );
}

type HeadingProps = ComponentPropsWithRef<"div"> & { wrap?: boolean };

export function CardHeading({ wrap, className, ...props }: HeadingProps) {
  return (
    <div
      {...props}
      className={joinClasses(
        "list-heading",
        styles["heading"],
        wrap && styles["wrap"],
        className,
      )}
    />
  );
}
