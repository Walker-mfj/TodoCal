import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Input } from "./input";

it("preserves the native input contract", () => {
  const ref = createRef<HTMLInputElement>();
  const onChange = vi.fn();
  const view = render(
    <form>
      <label htmlFor="minutes">Minutes</label>
      <Input
        id="minutes"
        ref={ref}
        type="number"
        name="minutes"
        min={1}
        max={180}
        required
        defaultValue={25}
        onChange={onChange}
        className="custom"
        aria-describedby="hint"
      />
      <span id="hint">Session length</span>
    </form>,
  );
  const input = screen.getByRole("spinbutton", { name: "Minutes" });
  expect(ref.current).toBe(input);
  expect(input).toHaveClass("custom", "control");
  expect(input).toBeRequired();
  expect(input).toHaveAccessibleDescription("Session length");
  expect(new FormData(input.closest("form")!).get("minutes")).toBe("25");
  fireEvent.change(input, { target: { value: "0" } });
  expect(onChange).toHaveBeenCalledOnce();
  expect(input).toBeInvalid();
  input.setAttribute("aria-invalid", "true");
  expect(input).toHaveAttribute("aria-invalid", "true");
  view.rerender(<Input ref={ref} disabled type="date" value="2026-12-02" />);
  expect(ref.current).toBeDisabled();
  expect(ref.current).toHaveValue("2026-12-02");
});
