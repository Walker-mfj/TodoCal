import uiStyles from "../styles/uiPrimitives.module.css";
import controlStyles from "../styles/formControls.module.css";
import buttonStyles from "../components/button/button.module.css";

/** Keep semantic integration hooks alongside locally scoped presentation classes. */
export function bindStyles(styles: Record<string, string> = {}) {
  return (value: string | undefined, control = false) => {
    const names = (value || "").split(/\s+/).filter(Boolean);
    const mapped = names.map(
      (name) => styles?.[name] || buttonStyles?.[name] || uiStyles?.[name],
    );
    const controls = control
      ? ["control", controlStyles?.control, buttonStyles?.button]
      : [];
    return [...new Set([...names, ...mapped, ...controls])]
      .filter(Boolean)
      .join(" ");
  };
}
