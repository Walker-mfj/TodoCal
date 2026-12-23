"use client";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ComponentPropsWithRef } from "react";
import { Input } from "../Input";
import { joinClasses } from "../../utils/classNames";
import styles from "./index.module.css";

export type ComboboxOption = {
  value: string;
  label: string;
  searchText?: string;
};

type Props = Pick<
  ComponentPropsWithRef<"input">,
  "id" | "ref" | "disabled" | "aria-label" | "aria-labelledby" | "placeholder"
> & {
  value: string;
  options: readonly ComboboxOption[];
  onChange: (value: string) => void;
  filterOption?: (option: ComboboxOption, query: string) => boolean;
  listLabel?: string;
  emptyMessage?: string;
  className?: string;
};

function defaultFilter(option: ComboboxOption, query: string) {
  return (option.searchText ?? option.label)
    .toLowerCase()
    .includes(query.toLowerCase());
}

export function Combobox({
  id,
  value,
  options,
  onChange,
  filterOption = defaultFilter,
  listLabel,
  emptyMessage = "No matching options.",
  className,
  disabled,
  ref,
  ...inputProps
}: Props) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [nativeDisabled, setNativeDisabled] = useState(false);
  useImperativeHandle(ref, () => input.current!, []);
  const expanded = open && !disabled && !nativeDisabled;
  const query = expanded ? (search ?? "") : "";
  const visible = options.filter((option) => filterOption(option, query));
  const activeIndex = visible.findIndex((option) => option.value === active);
  const activeOption = visible[activeIndex];
  const optionId = (value: string) =>
    `${listId}-option-${encodeURIComponent(value)}`;
  const close = useCallback(() => {
    setOpen(false);
    setSearch(null);
    setActive(null);
  }, []);
  const isDisabled = () => disabled || input.current?.matches(":disabled");
  const blockDisabled = () => {
    if (!isDisabled()) return false;
    close();
    return true;
  };
  const choose = (value: string) => {
    if (blockDisabled()) return;
    onChange(value);
    close();
  };

  // Native :disabled includes ancestor fieldsets and the first-legend exception.
  // Observe only ancestor fieldsets, not the entire document.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    const sync = () => {
      const next = element.matches(":disabled");
      setNativeDisabled(next);
      if (next) close();
    };
    sync();
    const observer = new MutationObserver(sync);
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (parent.tagName === "FIELDSET") {
        observer.observe(parent, {
          attributes: true,
          attributeFilter: ["disabled"],
        });
      }
    }
    return () => observer.disconnect();
  }, [disabled, close]);

  useEffect(() => {
    if (expanded && activeIndex >= 0) {
      list.current?.children[activeIndex]?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [expanded, activeIndex]);

  const classes = joinClasses("control", styles["control"], className);
  return (
    <div className={classes}>
      <Input
        {...inputProps}
        id={inputId}
        ref={input}
        disabled={disabled}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={
          expanded && activeOption ? optionId(activeOption.value) : undefined
        }
        autoComplete="off"
        value={
          expanded && search !== null
            ? search
            : (options.find((option) => option.value === value)?.label ?? value)
        }
        onFocus={() => {
          if (blockDisabled()) return;
          setOpen(true);
          setActive(null);
        }}
        onClick={() => {
          if (!blockDisabled()) setOpen(true);
        }}
        onBlur={close}
        onChange={(event) => {
          if (blockDisabled()) return;
          setSearch(event.target.value);
          setActive(null);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (blockDisabled()) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (!visible.length) return;
            const step = event.key === "ArrowDown" ? 1 : -1;
            const index =
              activeIndex < 0
                ? step === 1
                  ? 0
                  : visible.length - 1
                : (activeIndex + step + visible.length) % visible.length;
            setActive(visible[index]?.value ?? null);
          } else if (event.key === "Enter" && expanded) {
            event.preventDefault();
            const option =
              activeOption ?? (visible.length === 1 ? visible[0] : undefined);
            if (option) choose(option.value);
          } else if (event.key === "Escape" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />
      {expanded && (
        <div className={styles["dropdown"]}>
          <ul
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={listLabel ?? inputProps["aria-label"] ?? "Options"}
            ref={list}
            className={styles["options"]}
          >
            {visible.map((option) => (
              <li
                key={option.value}
                id={optionId(option.value)}
                role="option"
                aria-selected={option.value === value}
                className={
                  option.value === active ? styles["active"] : undefined
                }
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option.value)}
              >
                {option.label}
              </li>
            ))}
          </ul>
          {!visible.length && <p role="status">{emptyMessage}</p>}
        </div>
      )}
    </div>
  );
}
