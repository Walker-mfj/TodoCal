import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Checkbox } from "../Checkbox";
import { FormField, FormLabel } from "../FormField";
import { Input } from "../Input";
import { Select } from "../Select";
import { ValidatedForm } from "./index";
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

it("keeps a required checkbox error associated with the field", () => {
  const submit = vi.fn((e) => e.preventDefault());
  render(
    <ValidatedForm onSubmit={submit}>
      <FormField label="Accept terms" layout="checkbox">
        <Checkbox name="terms" required />
      </FormField>
      <button>Save</button>
    </ValidatedForm>,
  );
  const checkbox = screen.getByRole("checkbox", { name: "Accept terms" });
  fireEvent.click(screen.getByText("Save"));
  const error = screen.getByRole("alert");
  expect(error).toHaveClass("field-error");
  expect(checkbox.parentElement?.lastElementChild).toBe(error);
  expect(checkbox).toHaveAccessibleName("Accept terms");
  expect(checkbox).toHaveAccessibleDescription("Accept terms is required.");
  expect(checkbox).toHaveFocus();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(checkbox);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(checkbox).not.toHaveAttribute("aria-describedby");
  fireEvent.click(screen.getByText("Save"));
  expect(submit).toHaveBeenCalledOnce();
});

it("removes its temporary label and follows a renamed implicit label", () => {
  function Form({ label }: { label: string }) {
    return (
      <ValidatedForm>
        <FormLabel>
          {label}
          <Input name="title" required />
        </FormLabel>
        <button>Save</button>
      </ValidatedForm>
    );
  }
  const view = render(<Form label="Old title" />);
  const field = screen.getByRole("textbox", { name: "Old title" });
  fireEvent.click(screen.getByText("Save"));
  expect(field).toHaveAttribute("aria-label", "Old title");
  view.rerender(<Form label="New title" />);
  fireEvent.input(field, { target: { value: "Read" } });
  expect(field).not.toHaveAttribute("aria-label");
  expect(field).toHaveAccessibleName("New title");
  fireEvent.input(field, { target: { value: "" } });
  fireEvent.click(screen.getByText("Save"));
  const error = screen.getByRole("alert");
  expect(error).toHaveTextContent("New title is required.");
  expect(field).toHaveAccessibleName("New title");
});

it("preserves explicit aria-label values supplied during validation", () => {
  function Form({ label }: { label?: string }) {
    return (
      <ValidatedForm>
        <FormLabel>
          Title
          <Input required aria-label={label} />
        </FormLabel>
        <button>Save</button>
      </ValidatedForm>
    );
  }
  const view = render(<Form />);
  const field = screen.getByRole("textbox", { name: "Title" });
  fireEvent.click(screen.getByText("Save"));
  expect(field).toHaveAttribute("aria-label", "Title");
  view.rerender(<Form label="Custom title" />);
  fireEvent.input(field, { target: { value: "Read" } });
  expect(field).toHaveAttribute("aria-label", "Custom title");
  fireEvent.input(field, { target: { value: "" } });
  fireEvent.click(screen.getByText("Save"));
  fireEvent.input(field, { target: { value: "Write" } });
  expect(field).toHaveAttribute("aria-label", "Custom title");
});

it("cleans temporary labels when a server error moves to another field", () => {
  function Form({ field }: { field: string }) {
    return (
      <ValidatedForm fieldError={{ field, message: "Invalid value." }}>
        <FormLabel>
          First
          <Input name="first" />
        </FormLabel>
        <FormLabel>
          Second
          <Input name="second" />
        </FormLabel>
      </ValidatedForm>
    );
  }
  const view = render(<Form field="first" />);
  const first = screen.getByRole("textbox", { name: "First" });
  const second = screen.getByRole("textbox", { name: "Second" });
  expect(first).toHaveAttribute("aria-label", "First");
  view.rerender(<Form field="first" />);
  expect(first).toHaveAttribute("aria-label", "First");
  view.rerender(<Form field="second" />);
  expect(first).not.toHaveAttribute("aria-label");
  expect(first).toHaveAccessibleName("First");
  expect(second).toHaveAttribute("aria-label", "Second");
  fireEvent.input(second, { target: { value: "valid" } });
  expect(second).not.toHaveAttribute("aria-label");
  expect(second).toHaveAccessibleName("Second");
});

it("opens enclosing disclosures before focusing an invalid field", () => {
  const submit = vi.fn();
  render(
    <ValidatedForm onSubmit={submit}>
      <details>
        <summary>Outer</summary>
        <details>
          <summary>Inner</summary>
          <FormField label="Minutes">
            <Input type="number" required />
          </FormField>
        </details>
      </details>
      <button>Save</button>
    </ValidatedForm>,
  );
  const field = screen.getByLabelText("Minutes");
  fireEvent.click(screen.getByText("Save"));
  expect(screen.getByText("Outer").parentElement).toHaveAttribute("open");
  expect(screen.getByText("Inner").parentElement).toHaveAttribute("open");
  expect(field).toHaveFocus();
  expect(screen.getByRole("alert")).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
});
