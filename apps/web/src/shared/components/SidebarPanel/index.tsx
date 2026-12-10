"use client";
import { handleBackgroundTask } from "../../utils/handleBackgroundTask";
import { Button } from "../Button";
import { bindStyles } from "../../utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function SidebarPanel({
  label,
  eyebrow,
  title,
  closeLabel = "Close panel",
  className = "",
  disabled = false,
  onClose,
  children,
}: {
  label: string;
  eyebrow?: string;
  title?: string;
  closeLabel?: string;
  className?: string;
  disabled?: boolean;
  onClose: () => void | Promise<void>;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        disabled
      )
        return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if (
        typeof CSS !== "undefined" &&
        CSS.supports?.("selector(:popover-open)") &&
        document.querySelector(":popover-open")
      )
        return;
      const panels = document.querySelectorAll("[data-sidebar-panel]");
      if (panels[panels.length - 1] !== panel.current) return;
      if (event.target instanceof HTMLSelectElement) {
        event.target.blur();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      handleBackgroundTask(onClose());
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [disabled, onClose]);
  return (
    <aside
      ref={panel}
      data-sidebar-panel
      className={cx(`detail-panel ${className}`.trim())}
      aria-label={label}
    >
      <div className={cx("panel-heading")}>
        <div>
          {eyebrow && <p className={cx("eyebrow")}>{eyebrow}</p>}
          {title && <h2>{title}</h2>}
        </div>
        <Button
          type="button"
          className={cx("icon-button")}
          aria-label={closeLabel}
          disabled={disabled}
          onClick={onClose}
        >
          <X size={18} aria-hidden="true" />
        </Button>
      </div>
      {children}
    </aside>
  );
}
