import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Checkbox } from "../Checkbox";
import { Input } from "../Input";
import { Select } from "../Select";
import { FormField, FormLabel } from "./index";

it("associates a native control with a stable, unique caption", () => {
  const ref = createRef<HTMLInputElement>();
  const view = render(
    <>
      <FormField label={<strong>Task title</strong>}>
        <Input ref={ref} id="title" name="title" required />
      </FormField>
      <FormField label="Task title">
        <Input name="other" />
      </FormField>
    </>,
  );
  const [first, second] = screen.getAllByRole("textbox", {
    name: "Task title",
  });
  if (!first || !second) throw new Error("Expected both task title fields");
  expect(ref.current).toBe(first);
  expect(first).toHaveAttribute("id", "title");
  const id = first.getAttribute("aria-labelledby");
  expect(id).toBeTruthy();
  expect(second.getAttribute("aria-labelledby")).not.toBe(id);
  expect(ref.current?.labels?.[0]).toContainElement(first);
  view.rerender(
    <>
      <FormField label="Updated title">
        <Input ref={ref} id="title" name="title" required />
      </FormField>
      <FormField label="Task title">
        <Input name="other" />
      </FormField>
    </>,
  );
  expect(first).toHaveAttribute("aria-labelledby", id);
  expect(first).toHaveAccessibleName("Updated title");
});

it("preserves checkbox label activation and explicit accessible names", () => {
  const onChange = vi.fn();
  render(
    <>
      <FormField label="Sound" layout="checkbox">
        <Checkbox name="sound" onChange={onChange} />
      </FormField>
      <FormField label="Priority">
        <Select aria-label="Task priority">
          <option>High</option>
        </Select>
      </FormField>
      <FormLabel htmlFor="zone">Timezone</FormLabel>
      <Input id="zone" />
    </>,
  );
  const checkbox = screen.getByRole("checkbox", { name: "Sound" });
  fireEvent.click(screen.getByText("Sound"));
  expect(checkbox).toBeChecked();
  expect(onChange).toHaveBeenCalledOnce();
  expect(screen.getByRole("combobox", { name: "Task priority" })).toBeEnabled();
  expect(screen.getByLabelText("Timezone")).toHaveAttribute("id", "zone");
});
