"use client";
import { useEffect, useId, useRef, useState } from "react";
import type { ComponentPropsWithRef } from "react";
import { Input } from "../input/input";
import styles from "./combobox.module.css";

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
  ...inputProps
}: Props) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-list`;
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const expanded = open && !disabled;
  const visible = options.filter((option) => filterOption(option, search ?? ""));
  const activeIndex = visible.findIndex((option) => option.value === active);
  const optionId = (value: string) =>
    `${listId}-option-${encodeURIComponent(value)}`;
  const close = () => {
    setOpen(false);
    setSearch(null);
    setActive(null);
  };
  const choose = (value: string) => {
    onChange(value);
    close();
  };

  useEffect(() => {
    if (expanded && activeIndex >= 0) {
      list.current?.children[activeIndex]?.scrollIntoView?.({
        block: "nearest",
      });
    }
  }, [expanded, activeIndex]);

  const classes = ["control", styles.control, className]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={classes}>
      <Input
        {...inputProps}
        id={inputId}
        disabled={disabled}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-activedescendant={
          expanded && activeIndex >= 0
            ? optionId(visible[activeIndex].value)
            : undefined
        }
        autoComplete="off"
        value={
          expanded && search !== null
            ? search
            : (options.find((option) => option.value === value)?.label ?? value)
        }
        onFocus={() => {
          setOpen(true);
          setActive(null);
        }}
        onClick={() => setOpen(true)}
        onBlur={close}
        onChange={(event) => {
          setSearch(event.target.value);
          setActive(null);
          setOpen(true);
        }}
        onKeyDown={(event) => {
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
            setActive(visible[index].value);
          } else if (event.key === "Enter" && expanded) {
            event.preventDefault();
            if (activeIndex >= 0) choose(visible[activeIndex].value);
            else if (visible.length === 1) choose(visible[0].value);
          } else if (event.key === "Escape" && expanded) {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />
      {expanded && (
        <div className={styles.dropdown}>
          <ul
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={listLabel ?? inputProps["aria-label"] ?? "Options"}
            ref={list}
            className={styles.options}
          >
            {visible.map((option) => (
              <li
                key={option.value}
                id={optionId(option.value)}
                role="option"
                aria-selected={option.value === value}
                className={
                  option.value === active ? styles.active : undefined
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
