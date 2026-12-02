import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { TextArea } from "./textArea";

it("preserves native textarea props, refs and form values", () => {
  const ref = createRef<HTMLTextAreaElement>();
  const onChange = vi.fn();
  const view = render(
    <form>
      <label>
        Description
        <TextArea
          ref={ref}
          name="description"
          rows={3}
          maxLength={100}
          required
          defaultValue="Read"
          onChange={onChange}
          className="custom"
        />
      </label>
    </form>,
  );
  const field = screen.getByRole("textbox", { name: "Description" });
  expect(ref.current).toBe(field);
  expect(field).toHaveClass("control", "custom");
  expect(field).toHaveAttribute("rows", "3");
  expect(field).toHaveAttribute("maxlength", "100");
  expect(field).toBeRequired();
  fireEvent.change(field, { target: { value: "Write" } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(new FormData(field.closest("form")!).get("description")).toBe("Write");
  view.rerender(<TextArea ref={ref} disabled value="Done" />);
  expect(ref.current).toBeDisabled();
  expect(ref.current).toHaveValue("Done");
});
