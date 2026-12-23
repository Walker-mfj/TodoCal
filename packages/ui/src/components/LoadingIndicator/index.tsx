import { LoaderCircle } from "lucide-react";
import styles from "./index.module.css";
import a11y from "../../styles/uiPrimitives.module.css";
export function LoadingIndicator({
  size = 16,
  label,
  text,
}: {
  size?: number | undefined;
  label?: string;
  text?: string;
}) {
  const glyph = (
    <LoaderCircle
      className={styles["indicator"]}
      style={{ width: size, height: size }}
      size={size}
      aria-hidden="true"
      focusable="false"
    />
  );
  if (text) {
    return (
      <span
        className={styles["message"]}
        role={label ? "status" : undefined}
        aria-label={label}
      >
        {glyph}
        <span>{text}</span>
      </span>
    );
  }
  return label ? (
    <span role="status">
      {glyph}
      <span className={a11y["sr-only"]}>{label}</span>
    </span>
  ) : (
    glyph
  );
}
