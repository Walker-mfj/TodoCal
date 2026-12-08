import {
  cloneElement,
  useId,
  type ComponentPropsWithRef,
  type ReactElement,
  type ReactNode,
} from "react";
import styles from "./index.module.css";

type LabelProps = ComponentPropsWithRef<"label">;

export function FormLabel({ className, ...props }: LabelProps) {
  const classes = ["control", styles["label"], className]
    .filter(Boolean)
    .join(" ");
  return <label {...props} className={classes} />;
}

type Props = Omit<LabelProps, "children"> & {
  label: ReactNode;
  children: ReactElement<{
    "aria-label"?: string;
    "aria-labelledby"?: string;
  }>;
  layout?: "vertical" | "checkbox";
  after?: ReactNode;
};

export function FormField({
  label,
  children,
  layout = "vertical",
  after,
  className,
  ...props
}: Props) {
  const labelId = useId();
  const classes = [layout === "checkbox" && styles["checkbox"], className]
    .filter(Boolean)
    .join(" ");
  const control =
    children.props["aria-label"] || children.props["aria-labelledby"]
      ? children
      : cloneElement(children, { "aria-labelledby": labelId });
  const caption = (
    <span id={labelId} data-form-field-label="true">
      {label}
    </span>
  );
  return (
    <FormLabel {...props} className={classes}>
      {layout === "checkbox" ? control : caption}
      {layout === "checkbox" ? caption : control}
      {after}
    </FormLabel>
  );
}
