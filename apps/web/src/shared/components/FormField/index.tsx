import {
  cloneElement,
  useId,
  type ComponentPropsWithRef,
  type ReactElement,
  type ReactNode,
} from "react";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

type LabelProps = ComponentPropsWithRef<"label">;

export function FormLabel({ className, ...props }: LabelProps) {
  const classes = joinClasses("control", styles["label"], className);
  return <label {...props} className={classes} />;
}

type Props = Omit<LabelProps, "children"> & {
  label: ReactNode;
  children: ReactElement<{
    "aria-label"?: string;
    "aria-labelledby"?: string;
    "aria-describedby"?: string;
  }>;
  layout?: "vertical" | "checkbox";
  hint?: ReactNode;
  after?: ReactNode;
};

export function FormField({
  label,
  children,
  layout = "vertical",
  hint,
  after,
  className,
  ...props
}: Props) {
  const labelId = useId();
  const hintId = labelId + "-hint";
  const hasHint = hint != null && hint !== false;
  const classes = joinClasses(
    layout === "checkbox" && "check-label",
    layout === "checkbox" && styles["checkbox"],
    className,
  );
  const control = cloneElement(children, {
    ...(!children.props["aria-label"] &&
      !children.props["aria-labelledby"] && {
        "aria-labelledby": labelId,
      }),
    ...(hasHint && {
      "aria-describedby": [children.props["aria-describedby"], hintId]
        .filter(Boolean)
        .join(" "),
    }),
  });
  const caption = (
    <span id={labelId} data-form-field-label="true">
      {label}
    </span>
  );
  return (
    <FormLabel {...props} className={classes}>
      {layout === "checkbox" ? control : caption}
      {layout === "checkbox" ? caption : control}
      {hasHint && (
        <small id={hintId} data-form-field-hint="true">
          {hint}
        </small>
      )}
      {after}
    </FormLabel>
  );
}
