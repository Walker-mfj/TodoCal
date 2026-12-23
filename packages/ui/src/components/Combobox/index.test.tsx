import { requiredAt } from "../../../../../tests/web/requiredAt";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Fieldset } from "../Fieldset";
import { Combobox } from "./index";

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
  expect(requiredAt(same, 0).id).not.toBe(requiredAt(same, 1).id);
  const list = screen.getByRole("listbox");
  expect(input).toHaveAttribute("aria-controls", list.id);
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute(
    "aria-activedescendant",
    requiredAt(same, 0).id,
  );
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute(
    "aria-activedescendant",
    requiredAt(same, 1).id,
  );
  fireEvent.keyDown(input, { key: "Enter" });
  expect(change).toHaveBeenCalledWith("two");
  expect(input).toHaveValue("Same");
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).not.toHaveAttribute("aria-activedescendant");
  fireEvent.focus(input);
  const reopened = screen.getAllByRole("option", { name: "Same" });
  expect(requiredAt(reopened, 1).id).toBe(requiredAt(same, 1).id);
});

it("filters, restores selection and supports pointer choice", () => {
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

it("clears search and active option when disabled and reenabled", () => {
  const change = vi.fn();
  const view = render(
    <Combobox value="one" options={options} onChange={change} />,
  );
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "third" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input).toHaveAttribute("aria-expanded", "true");
  expect(input).toHaveAttribute("aria-activedescendant");
  view.rerender(
    <Combobox value="one" options={options} onChange={change} disabled />,
  );
  expect(input).toBeDisabled();
  expect(input).toHaveValue("Same");
  expect(input).not.toHaveAttribute("aria-activedescendant");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  view.rerender(<Combobox value="one" options={options} onChange={change} />);
  expect(input).toBeEnabled();
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).toHaveValue("Same");
  fireEvent.click(input);
  expect(screen.getAllByRole("option")).toHaveLength(3);
  expect(input).not.toHaveAttribute("aria-activedescendant");
  expect(change).not.toHaveBeenCalled();
});

it("closes when an ancestor fieldset is disabled", async () => {
  const change = vi.fn();
  function Example({ disabled }: { disabled: boolean }) {
    return (
      <Fieldset disabled={disabled}>
        <Combobox value="one" options={options} onChange={change} />
      </Fieldset>
    );
  }
  const view = render(<Example disabled={false} />);
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "third" } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  view.rerender(<Example disabled />);
  expect(input).toBeDisabled();
  await waitFor(() => {
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
  expect(input).toHaveValue("Same");
  expect(input).not.toHaveAttribute("aria-activedescendant");
  view.rerender(<Example disabled={false} />);
  expect(input).toBeEnabled();
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(input).toHaveValue("Same");
  fireEvent.click(input);
  await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
  expect(input).not.toHaveAttribute("aria-activedescendant");
  expect(change).not.toHaveBeenCalled();
});

it("blocks option clicks before the fieldset observer runs", () => {
  const change = vi.fn();
  const fieldset = createRef<HTMLFieldSetElement>();
  render(
    <Fieldset ref={fieldset}>
      <Combobox value="one" options={options} onChange={change} />
    </Fieldset>,
  );
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  const option = screen.getByRole("option", { name: "Third" });
  fieldset.current!.disabled = true;
  fireEvent.click(option);
  expect(change).not.toHaveBeenCalled();
  expect(input).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
});

it("respects the native first legend exception", () => {
  const change = vi.fn();
  render(
    <Fieldset disabled>
      <legend>
        <Combobox value="one" options={options} onChange={change} />
      </legend>
    </Fieldset>,
  );
  const input = screen.getByRole("combobox");
  expect(input).toBeEnabled();
  fireEvent.focus(input);
  fireEvent.click(screen.getByRole("option", { name: "Third" }));
  expect(change).toHaveBeenCalledWith("three");
});
