import { fireEvent, render, screen } from "@testing-library/react";
import { Pause } from "lucide-react";
import { expect, it, vi } from "vitest";
import { Button } from "./button";

it("keeps the label and replaces the icon while loading", () => {
  const onClick = vi.fn();
  const view = render(
    <Button loading={false} icon={<Pause />} onClick={onClick}>
      Pause
    </Button>,
  );
  const button = screen.getByRole("button", { name: "Pause" });
  expect(button).toHaveAttribute("aria-busy", "false");
  expect(button.querySelector(".lucide-pause")).not.toBeNull();
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  view.rerender(
    <Button loading icon={<Pause />} onClick={onClick}>
      Pause
    </Button>,
  );
  expect(button).toHaveAccessibleName("Pause");
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(button.querySelectorAll("svg")).toHaveLength(1);
  expect(button.querySelector(".lucide-loader-circle")).not.toBeNull();
  expect(button.querySelector(".lucide-pause")).toBeNull();
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  view.rerender(<Button loading={false}>Pause</Button>);
  expect(button).toBeEnabled();
  expect(button.querySelector("svg")).toBeNull();
});

it("preserves native button props and icon-only controls", () => {
  const view = render(
    <Button
      loading
      disabled
      type="button"
      aria-label="Complete task"
      spinnerSize={14}
    />,
  );
  const button = screen.getByRole("button", { name: "Complete task" });
  expect(button).toHaveAttribute("type", "button");
  expect(button.querySelector("svg")).toHaveAttribute("width", "14");
  view.rerender(
    <Button loading={false} disabled aria-label="Complete task" />,
  );
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "false");
});

it("defaults to default outlined", () => {
  render(<Button className="wide">Cancel</Button>);
  const button = screen.getByRole("button", { name: "Cancel" });
  expect(button).toBeEnabled();
  expect(button).toHaveClass("wide");
  expect(button).toHaveAttribute("data-button-color", "default");
  expect(button).toHaveAttribute("data-button-variant", "outlined");
  expect(button).not.toHaveAttribute("color");
});

it("supports all color and variant combinations", () => {
  const colors = ["default", "primary", "danger"] as const;
  const variants = ["outlined", "dashed", "solid", "filled"] as const;
  render(
    <>
      {colors.flatMap((color) =>
        variants.map((variant) => (
          <Button key={color + variant} color={color} variant={variant}>
            {color} {variant}
          </Button>
        )),
      )}
    </>,
  );
  for (const color of colors) {
    for (const variant of variants) {
      const name = color + " " + variant;
      const button = screen.getByRole("button", { name });
      expect(button).toHaveAttribute("data-button-color", color);
      expect(button).toHaveAttribute("data-button-variant", variant);
      expect(button).toBeEnabled();
    }
  }
});
