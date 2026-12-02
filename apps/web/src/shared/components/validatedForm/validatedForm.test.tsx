import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FormField, FormLabel } from "../formField/formField";
import { Input } from "../input/input";
import { Select } from "../select/select";
import { ValidatedForm } from "./validatedForm";
it("shows an accessible custom error and prevents an invalid submission", () => {
  const submit = vi.fn((e) => e.preventDefault());
  render(
    <ValidatedForm onSubmit={submit}>
      <label>
        Task title
        <input required />
      </label>
      <button>Create</button>
    </ValidatedForm>,
  );
  fireEvent.click(screen.getByText("Create"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Task title is required.",
  );
  expect(screen.getByLabelText("Task title")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.getByLabelText("Task title").nextElementSibling).toBe(
    screen.getByRole("alert"),
  );
  expect(submit).not.toHaveBeenCalled();
  fireEvent.input(screen.getByLabelText("Task title"), {
    target: { value: "Read" },
  });
  fireEvent.click(screen.getByText("Create"));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Task title")).not.toHaveAttribute(
    "aria-describedby",
  );
});

it("places a shared select error outside the chevron wrapper", () => {
  const submit = vi.fn((e) => e.preventDefault());
  render(
    <ValidatedForm onSubmit={submit}>
      <label>
        Priority
        <Select name="priority" required defaultValue="">
          <option value="">Choose</option>
          <option value="high">High</option>
        </Select>
      </label>
      <button>Create</button>
    </ValidatedForm>,
  );
  const field = screen.getByRole("combobox", { name: "Priority" });
  fireEvent.click(screen.getByText("Create"));
  const error = screen.getByRole("alert");
  expect(error).toHaveTextContent("Priority is required.");
  expect(field).toHaveFocus();
  expect(field).toHaveAccessibleDescription("Priority is required.");
  expect(field.parentElement?.nextElementSibling).toBe(error);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.input(field, { target: { value: "high" } });
  fireEvent.click(screen.getByText("Create"));
  expect(submit).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("preserves descriptions through repeated validation and clear", () => {
  render(
    <ValidatedForm>
      <label>
        Minutes
        <Input
          name="minutes"
          required
          aria-describedby="minutes-hint minutes-unit"
        />
      </label>
      <span id="minutes-hint">Enter a duration.</span>
      <span id="minutes-unit">In minutes.</span>
      <button>Create</button>
    </ValidatedForm>,
  );
  const field = screen.getByRole("textbox", { name: "Minutes" });
  const submit = screen.getByText("Create");
  fireEvent.click(submit);
  const error = screen.getByRole("alert");
  expect(field).toHaveAttribute(
    "aria-describedby",
    `minutes-hint minutes-unit ${error.id}`,
  );
  expect(field).toHaveAccessibleDescription(
    "Enter a duration. In minutes. Minutes is required.",
  );
  fireEvent.click(submit);
  expect(field).toHaveAttribute(
    "aria-describedby",
    `minutes-hint minutes-unit ${error.id}`,
  );
  fireEvent.input(field, { target: { value: "25" } });
  expect(field).toHaveAttribute(
    "aria-describedby",
    "minutes-hint minutes-unit",
  );
  expect(field).toHaveAccessibleDescription("Enter a duration. In minutes.");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("removes the owned error ID when the server error moves fields", () => {
  function Form({ field }: { field: string }) {
    return (
      <ValidatedForm fieldError={{ field, message: "Invalid value." }}>
        <Input name="first" aria-label="First" aria-describedby="hint" />
        <Input name="second" aria-label="Second" aria-describedby="hint" />
        <span id="hint">Keep this hint.</span>
      </ValidatedForm>
    );
  }
  const view = render(<Form field="first" />);
  const first = screen.getByRole("textbox", { name: "First" });
  const second = screen.getByRole("textbox", { name: "Second" });
  const errorId = screen.getByRole("alert").id;
  expect(first).toHaveAttribute("aria-describedby", `hint ${errorId}`);
  view.rerender(<Form field="first" />);
  expect(first).toHaveAttribute("aria-describedby", `hint ${errorId}`);
  view.rerender(<Form field="second" />);
  expect(first).toHaveAttribute("aria-describedby", "hint");
  expect(first).not.toHaveAttribute("aria-invalid");
  expect(second).toHaveAttribute("aria-describedby", `hint ${errorId}`);
  fireEvent.input(second, { target: { value: "valid" } });
  expect(second).toHaveAttribute("aria-describedby", "hint");
});

it("validates nested captions without changing the accessible name", () => {
  const submit = vi.fn((e) => e.preventDefault());
  render(
    <ValidatedForm onSubmit={submit}>
      <FormField label={<strong>Focus minutes</strong>}>
        <Input
          name="minutes"
          type="number"
          min={1}
          max={180}
          required
          defaultValue="0"
          aria-describedby="hint"
        />
      </FormField>
      <span id="hint">Duration in minutes.</span>
      <button>Save</button>
    </ValidatedForm>,
  );
  const field = screen.getByRole("spinbutton", { name: "Focus minutes" });
  const labelId = field.getAttribute("aria-labelledby");
  fireEvent.click(screen.getByText("Save"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Focus minutes must be at least 1.",
  );
  expect(field).toHaveFocus();
  expect(field).toHaveAccessibleName("Focus minutes");
  expect(field).toHaveAttribute("aria-labelledby", labelId);
  expect(field).not.toHaveAttribute("aria-label");
  expect(field).toHaveAccessibleDescription(
    "Duration in minutes. Focus minutes must be at least 1.",
  );
  fireEvent.input(field, { target: { value: "25" } });
  expect(field).toHaveAccessibleDescription("Duration in minutes.");
  fireEvent.click(screen.getByText("Save"));
  expect(submit).toHaveBeenCalledOnce();
});

it("keeps select errors outside the wrapper and label text", () => {
  render(
    <ValidatedForm>
      <FormField label={<strong>Priority</strong>}>
        <Select name="priority" required defaultValue="">
          <option value="">Choose</option>
          <option value="high">High</option>
        </Select>
      </FormField>
      <button>Save</button>
    </ValidatedForm>,
  );
  const field = screen.getByRole("combobox", { name: "Priority" });
  fireEvent.click(screen.getByText("Save"));
  const error = screen.getByRole("alert");
  expect(error).toHaveTextContent("Priority is required.");
  expect(field.parentElement?.nextElementSibling).toBe(error);
  expect(field).toHaveAccessibleName("Priority");
  expect(field).toHaveAccessibleDescription("Priority is required.");
});

it("supports standalone explicit labels with nested text", () => {
  render(
    <ValidatedForm>
      <FormLabel htmlFor="title">
        <strong>Task title</strong>
      </FormLabel>
      <div>
        <Input id="title" required />
      </div>
      <button>Save</button>
    </ValidatedForm>,
  );
  const field = screen.getByRole("textbox", { name: "Task title" });
  fireEvent.click(screen.getByText("Save"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Task title is required.",
  );
  expect(field).toHaveAccessibleName("Task title");
  expect(field).not.toHaveAttribute("aria-label");
});
