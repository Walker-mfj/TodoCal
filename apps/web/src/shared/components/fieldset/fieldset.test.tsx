import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { Button } from "../button/button";
import { Input } from "../input/input";
import { Fieldset } from "./fieldset";

it("preserves legend, ref, disabled inheritance and form submission", () => {
  const ref = createRef<HTMLFieldSetElement>();
  function Form({ disabled }: { disabled: boolean }) {
    return (
      <form>
        <Fieldset ref={ref} disabled={disabled} className="custom">
          <legend>Settings</legend>
          <Input name="minutes" aria-label="Minutes" defaultValue="25" />
          <Button type="button">Preview</Button>
        </Fieldset>
      </form>
    );
  }
  const view = render(<Form disabled />);
  const group = screen.getByRole("group", { name: "Settings" });
  const input = screen.getByRole("textbox", { name: "Minutes" });
  expect(ref.current).toBe(group);
  expect(group).toHaveClass("custom");
  expect(input).toBeDisabled();
  expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
  expect(new FormData(input.closest("form")!).has("minutes")).toBe(false);
  view.rerender(<Form disabled={false} />);
  expect(input).toBeEnabled();
  expect(new FormData(input.closest("form")!).get("minutes")).toBe("25");
});
