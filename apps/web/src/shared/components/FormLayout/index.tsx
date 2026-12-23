import type { ComponentPropsWithRef } from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

export function FormSection({
  className,
  ...props
}: ComponentPropsWithRef<"section">) {
  return (
    <section
      {...props}
      className={joinClasses("section", styles["section"], className)}
    />
  );
}

export function FormRow({ className, ...props }: ComponentPropsWithRef<"div">) {
  return (
    <div
      {...props}
      className={joinClasses("form-row", styles["form-row"], className)}
    />
  );
}

export function FieldGroup({
  className,
  ...props
}: ComponentPropsWithRef<"div">) {
  return (
    <div
      {...props}
      className={joinClasses(
        "field-with-hint",
        styles["field-group"],
        className,
      )}
    />
  );
}
