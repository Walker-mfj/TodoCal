"use client";
import { handleBackgroundTask } from "@digitalhome/utils/handleBackgroundTask";
import { Alert } from "../Alert";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type SubmitEvent,
} from "react";
import { createPortal } from "react-dom";
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type InvalidField = {
  field: Field;
  generatedLabel?: string;
};

function descriptionIds(field: Field) {
  return (field.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter(Boolean);
}

function clearFieldError({ field, generatedLabel }: InvalidField, id: string) {
  field.removeAttribute("aria-invalid");
  if (
    generatedLabel !== undefined &&
    field.getAttribute("aria-label") === generatedLabel
  ) {
    field.removeAttribute("aria-label");
  }
  const ids = descriptionIds(field).filter((value) => value !== id);
  if (ids.length) {
    field.setAttribute("aria-describedby", ids.join(" "));
  } else {
    field.removeAttribute("aria-describedby");
  }
}

function fieldLabel(field: Field) {
  const labelledBy = (field.getAttribute("aria-labelledby") || "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => field.ownerDocument.getElementById(id)?.textContent || "")
    .join(" ")
    .trim();
  if (labelledBy) return labelledBy;
  const explicit = field.getAttribute("aria-label")?.trim();
  if (explicit) return explicit;
  const label = field.labels?.[0];
  if (!label) return "";
  const caption = label.querySelector("[data-form-field-label]");
  if (caption) return caption.textContent?.trim() || "";
  const copy = label.cloneNode(true) as HTMLLabelElement;
  copy
    .querySelectorAll(
      'input, select, textarea, button, [role="alert"], [aria-hidden="true"]',
    )
    .forEach((element) => element.remove());
  return (copy.textContent || "").replace(/\s+/g, " ").trim();
}

function message(field: Field) {
  const label = fieldLabel(field) || "This field";
  const validity = field.validity;
  if (validity.valueMissing) return `${label} is required.`;
  if (validity.typeMismatch)
    return `Enter a valid ${field instanceof HTMLInputElement && field.type === "email" ? "email address" : label.toLowerCase()}.`;
  if (field instanceof HTMLInputElement) {
    if (validity.rangeUnderflow)
      return `${label} must be at least ${field.min}.`;
    if (validity.rangeOverflow)
      return `${label} must be no more than ${field.max}.`;
    if (validity.tooShort)
      return `${label} must contain at least ${field.minLength} characters.`;
  }
  return `Check ${label.toLowerCase()} and enter a valid value.`;
}
export function ValidatedForm({
  children,
  onSubmit,
  fieldError,
  ...props
}: Omit<ComponentProps<"form">, "onSubmit"> & {
  onSubmit?: (event: SubmitEvent<HTMLFormElement>) => void | Promise<unknown>;
  fieldError?: { field: string; message: string } | null;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const id = useId();
  const invalid = useRef<InvalidField | null>(null);
  const clear = () => {
    if (invalid.current) clearFieldError(invalid.current, id);
    invalid.current = null;
    setError("");
  };
  const show = useCallback(
    (field: Field, text: string) => {
      if (invalid.current) clearFieldError(invalid.current, id);
      const current: InvalidField = { field };
      invalid.current = current;
      field.setAttribute("aria-invalid", "true");
      const ids = new Set([...descriptionIds(field), id]);
      field.setAttribute("aria-describedby", [...ids].join(" "));
      if (
        !field.hasAttribute("aria-label") &&
        !field.hasAttribute("aria-labelledby") &&
        field.labels?.[0]?.contains(field)
      ) {
        const label = fieldLabel(field);
        if (label) {
          field.setAttribute("aria-label", label);
          current.generatedLabel = label;
        }
      }
      const parent = field.parentElement;
      setHost(
        parent?.hasAttribute("data-select-wrapper")
          ? parent.parentElement
          : parent,
      );
      setError(text);
      // A collapsed section can contain an invalid input. Reveal all
      // enclosing disclosures before focusing the field.
      for (
        let parent = field.parentElement;
        parent;
        parent = parent.parentElement
      ) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      field.focus();
    },
    [id],
  );
  useEffect(() => {
    if (!fieldError) return;
    const field = form.current?.elements.namedItem(fieldError.field);
    if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLSelectElement ||
      field instanceof HTMLTextAreaElement
    )
      show(field, fieldError.message);
  }, [fieldError, show]);
  return (
    <form
      ref={form}
      {...props}
      noValidate
      onInvalid={(e) => e.preventDefault()}
      onInput={clear}
      onSubmit={(e) => {
        clear();
        const field = Array.from(e.currentTarget.elements).find(
          (element) =>
            (element instanceof HTMLInputElement ||
              element instanceof HTMLSelectElement ||
              element instanceof HTMLTextAreaElement) &&
            !element.validity.valid &&
            element.willValidate,
        ) as Field | undefined;
        if (field) {
          e.preventDefault();
          show(field, message(field));
          return;
        }
        handleBackgroundTask(onSubmit?.(e));
      }}
    >
      {error &&
        host &&
        createPortal(
          <Alert as="span" tone="error" variant="field" id={id} role="alert">
            {error}
          </Alert>,
          host,
        )}
      {children}
    </form>
  );
}
