import { it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
