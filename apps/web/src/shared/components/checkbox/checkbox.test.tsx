import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Checkbox } from "./checkbox";

it("preserves native checkbox keyboard and submission behavior", async () => {
  const user = userEvent.setup();
  const ref = createRef<HTMLInputElement>();
  const onChange = vi.fn();
  const view = render(
    <form>
      <label>
        <Checkbox ref={ref} name="sound" required onChange={onChange} />
        Sound
      </label>
    </form>,
  );
  const checkbox = screen.getByRole("checkbox", { name: "Sound" });
  expect(ref.current).toBe(checkbox);
  expect(checkbox).toBeInvalid();
  expect(new FormData(checkbox.closest("form")!).has("sound")).toBe(false);
  await user.tab();
  expect(checkbox).toHaveFocus();
  await user.keyboard(" ");
  expect(checkbox).toBeChecked();
  expect(onChange).toHaveBeenCalledOnce();
  expect(new FormData(checkbox.closest("form")!).get("sound")).toBe("on");
  view.rerender(<Checkbox ref={ref} checked disabled />);
  expect(ref.current).toBeChecked();
  expect(ref.current).toBeDisabled();
});
