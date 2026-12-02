import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Switch } from "./switch";

it("supports keyboard, pointer, controlled checked state and native refs", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  const submit = vi.fn((event) => event.preventDefault());
  const ref = createRef<HTMLButtonElement>();
  function Example() {
    const [checked, setChecked] = useState(false);
    return (
      <form onSubmit={submit}>
        <Switch
          ref={ref}
          aria-label="Enabled"
          checked={checked}
          onCheckedChange={(next) => {
            change(next);
            setChecked(next);
          }}
        />
      </form>
    );
  }
  render(<Example />);
  const control = screen.getByRole("switch", { name: "Enabled" });
  expect(ref.current).toBe(control);
  expect(control).toHaveAttribute("type", "button");
  expect(control).not.toBeChecked();
  await user.tab();
  expect(control).toHaveFocus();
  await user.keyboard(" ");
  expect(control).toBeChecked();
  await user.keyboard("{Enter}");
  expect(control).not.toBeChecked();
  await user.click(control);
  expect(control).toBeChecked();
  expect(change.mock.calls).toEqual([[true], [false], [true]]);
  expect(submit).not.toHaveBeenCalled();
});

it("does not toggle while disabled", async () => {
  const user = userEvent.setup();
  const change = vi.fn();
  render(
    <Switch
      aria-label="Enabled"
      checked
      disabled
      onCheckedChange={change}
    />,
  );
  const control = screen.getByRole("switch");
  expect(control).toBeDisabled();
  await user.click(control);
  expect(change).not.toHaveBeenCalled();
  expect(control).toBeChecked();
});
