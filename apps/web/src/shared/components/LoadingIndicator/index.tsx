import { LoaderCircle } from "lucide-react";
import styles from "./index.module.css";
import a11y from "../../styles/uiPrimitives.module.css";
export function LoadingIndicator({
  size = 16,
  label,
  besideText = false,
}: {
  size?: number | undefined;
  label?: string;
  besideText?: boolean;
}) {
  const glyph = (
    <LoaderCircle
      className={[styles["indicator"], besideText && styles["beside-text"]]
        .filter(Boolean)
        .join(" ")}
      style={{ width: size, height: size }}
      size={size}
      aria-hidden="true"
      focusable="false"
    />
  );
  return label ? (
    <span role="status">
      {glyph}
      <span className={a11y["sr-only"]}>{label}</span>
    </span>
  ) : (
    glyph
  );
}
