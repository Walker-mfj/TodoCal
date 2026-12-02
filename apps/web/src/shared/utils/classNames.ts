import uiStyles from "../styles/uiPrimitives.module.css";
import controlStyles from "../styles/formControls.module.css";
import buttonStyles from "../components/button/button.module.css";

/** Keep semantic integration hooks alongside locally scoped presentation classes. */
export function bindStyles(styles: Record<string, string> = {}) {
  return (value: string | undefined, control = false) => {
    const names = (value || "").split(/\s+/).filter(Boolean);
    return [
      ...new Set([
        ...names,
        ...names
          .map((name) => styles?.[name] || buttonStyles?.[name] || uiStyles?.[name])
          .filter(Boolean),
        ...(control
          ? ["control", controlStyles?.control, buttonStyles?.button]
          : []),
      ]),
    ]
      .filter(Boolean)
      .join(" ");
  };
}
