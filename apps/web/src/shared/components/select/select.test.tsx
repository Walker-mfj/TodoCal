import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Select } from "./select";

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
