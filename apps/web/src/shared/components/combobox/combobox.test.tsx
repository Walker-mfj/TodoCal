import { fireEvent, render, screen } from "@testing-library/react";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Combobox } from "./combobox";

const options = [
  { value: "one", label: "Same", searchText: "first" },
  { value: "two", label: "Same", searchText: "second" },
  { value: "three", label: "Third" },
];

it("uses unique stable option IDs and selects by keyboard identity", () => {
  const change = vi.fn();
  const ref = createRef<HTMLInputElement>();
  function Example() {
    const [value, setValue] = useState("one");
    return (
      <Combobox
        ref={ref}
        aria-label="Choice"
        value={value}
        options={options}
        onChange={(next) => {
          change(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Example />);
  const input = screen.getByRole("combobox");
  expect(ref.current).toBe(input);
  fireEvent.focus(input);
  const same = screen.getAllByRole("option", { name: "Same" });
  expect(same[0].id).not.toBe(same[1].id);
  const list = screen.getByRole("listbox");
  expect(input).toHaveAttribute("aria-controls", list.id);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", same[0].id);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-activedescendant", same[1].id);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("two");
  expect(input).toHaveValue("Same");
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).not.toHaveAttribute("aria-activedescendant");
  fireEvent.focus(input);
  const reopened = screen.getAllByRole("option", { name: "Same" });
  expect(reopened[1].id).toBe(same[1].id);
});

it("filters search text, restores selection and supports pointer choice", () => {
  const change = vi.fn();
  render(
    <Combobox
      aria-label="Choice"
      value="one"
      options={options}
      onChange={change}
    />,
  );
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: "missing" } });
  expect(screen.getByRole("status")).toHaveTextContent("No matching options.");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input).toHaveValue("Same");
  fireEvent.change(input, { target: { value: "second" } });
  fireEvent.click(screen.getByRole("option", { name: "Same" }));
  expect(change).toHaveBeenCalledWith("two");
  fireEvent.change(input, { target: { value: "third" } });
  fireEvent.blur(input);
  expect(input).toHaveValue("Same");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("supports single-result Enter and disabled inputs", () => {
  const change = vi.fn();
  const view = render(
    <Combobox value="one" options={options} onChange={change} />,
  );
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "third" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("three");
  view.rerender(
    <Combobox value="one" options={options} onChange={change} disabled />,
  );
  expect(input).toBeDisabled();
  expect(input).toHaveAttribute("aria-expanded", "false");
});
