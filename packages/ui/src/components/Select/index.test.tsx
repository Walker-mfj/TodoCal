import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Select } from "./index";

it("owns the chevron wrapper and preserves native select semantics", () => {
  const ref = createRef<HTMLSelectElement>();
  const onChange = vi.fn();
  const view = render(
    <form>
      <label>
        Priority
        <Select
          ref={ref}
          name="priority"
          required
          defaultValue=""
          onChange={onChange}
          className="custom"
          wrapperClassName="layout"
        >
          <option value="">Choose</option>
          <optgroup label="Priorities">
            <option value="high">High</option>
          </optgroup>
        </Select>
      </label>
    </form>,
  );
  const select = screen.getByRole("combobox", { name: "Priority" });
  expect(ref.current).toBe(select);
  expect(select).toHaveClass("control", "custom");
  expect(select.parentElement).toHaveClass("select-wrap", "layout");
  expect(select.parentElement).not.toHaveAttribute("tabindex");
  expect(select.parentElement).toHaveAttribute("data-select-dropdown", "true");
  expect(select).toBeInvalid();
  fireEvent.change(select, { target: { value: "high" } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(new FormData(select.closest("form")!).get("priority")).toBe("high");
  view.rerender(
    <Select ref={ref} disabled value="high">
      <option value="high">High</option>
    </Select>,
  );
  expect(ref.current).toBeDisabled();
  expect(ref.current).toHaveValue("high");
});

it("preserves listbox semantics without dropdown styling", () => {
  const ref = createRef<HTMLSelectElement>();
  const view = render(
    <form>
      <Select
        ref={ref}
        multiple
        size={5}
        name="priority"
        aria-label="Priorities"
        defaultValue={["low", "high"]}
      >
        <option value="low">Low</option>
        <option value="high">High</option>
      </Select>
    </form>,
  );
  const listbox = screen.getByRole("listbox", { name: "Priorities" });
  expect(ref.current).toBe(listbox);
  expect(listbox).toHaveAttribute("multiple");
  expect(listbox).toHaveAttribute("size", "5");
  expect(listbox.parentElement).not.toHaveAttribute("data-select-dropdown");
  expect(listbox).toHaveValue(["low", "high"]);
  expect(new FormData(listbox.closest("form")!).getAll("priority")).toEqual([
    "low",
    "high",
  ]);
  view.rerender(
    <Select ref={ref} size={3} aria-label="Priorities" defaultValue="low">
      <option value="low">Low</option>
    </Select>,
  );
  expect(screen.getByRole("listbox").parentElement).not.toHaveAttribute(
    "data-select-dropdown",
  );
  view.rerender(
    <Select ref={ref} size={1} aria-label="Priorities" defaultValue="low">
      <option value="low">Low</option>
    </Select>,
  );
  // The DOM role matcher treats an explicit size=1 as a listbox.
  const single = screen.getByLabelText("Priorities");
  expect(ref.current).toBe(single);
  expect(single).toHaveAttribute("size", "1");
  expect(single).not.toHaveAttribute("multiple");
  expect(single.parentElement).toHaveAttribute("data-select-dropdown", "true");
});

it("renders data options after caller-provided choices and submits the native value", () => {
  const ref = createRef<HTMLSelectElement>();
  const onChange = vi.fn();
  const options = [
    { value: "old", label: "Archived", disabled: true },
    { value: "new", label: "Active" },
  ] as const;
  render(
    <form>
      <Select
        aria-label="Project"
        ref={ref}
        name="project"
        required
        defaultValue=""
        options={options}
        onChange={onChange}
      >
        <option value="">Choose a project</option>
      </Select>
    </form>,
  );
  const select = screen.getByRole("combobox", { name: "Project" });
  expect(ref.current).toBe(select);
  expect(select).toBeInvalid();
  expect(screen.getAllByRole("option").map((item) => item.textContent)).toEqual(
    ["Choose a project", "Archived", "Active"],
  );
  expect(screen.getByRole("option", { name: "Archived" })).toBeDisabled();
  fireEvent.change(select, { target: { value: "new" } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(new FormData(select.closest("form")!).get("project")).toBe("new");
});
