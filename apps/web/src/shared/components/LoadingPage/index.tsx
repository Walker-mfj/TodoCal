import { LoadingIndicator } from "../LoadingIndicator";
import styles from "./index.module.css";
export function LoadingPage({
  label = "Opening your workspace…",
}: {
  label?: string;
}) {
  return (
    <main className={styles["page"]}>
      <span aria-busy="true">
        <LoadingIndicator size={32} />
      </span>
      <p role="status">{label}</p>
    </main>
  );
}
