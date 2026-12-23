import uiStyles from "../styles/uiPrimitives.module.css";

export function joinClasses(...names: (string | false | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

/** Keep semantic integration hooks alongside locally scoped presentation classes. */
export function bindStyles(styles: Record<string, string> = {}) {
  return (value: string | undefined) => {
    const names = (value || "").split(/\s+/).filter(Boolean);
    return [
      ...new Set([
        ...names,
        ...names
          .map((name) => styles?.[name] || uiStyles?.[name])
          .filter(Boolean),
      ]),
    ]
      .filter(Boolean)
      .join(" ");
  };
}
