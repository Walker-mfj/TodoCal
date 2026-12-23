import { ArrowUpRight, type LucideIcon } from "lucide-react";
import styles from "./index.module.css";

// Apps are separately built Next.js documents. Use full document navigation
// so each app boots with its own assets and freshly restored account.
export function AppSwitcher({
  href,
  label,
  icon: Icon,
}: {
  href: `/${string}`;
  label: string;
  icon: LucideIcon;
}) {
  return (
    <a href={href} className={styles["link"]}>
      <Icon size={17} aria-hidden="true" />
      {label}
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}
