import { fireEvent, render, screen } from "@testing-library/react";
import { Pause } from "lucide-react";
import { expect, it, vi } from "vitest";
import { Button } from "./button";

it("keeps the full label, replaces the icon, and disables only while pending", () => {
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

it("supports ordinary buttons and semantic colors without a loading prop", () => {
  render(
    <>
      <Button>Cancel</Button>
      <Button color="primary" className="wide">
        Save
      </Button>
      <Button color="danger">Delete</Button>
      <Button color="danger" variant="solid">
        Confirm delete
      </Button>
    </>,
  );
  expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Save" })).toHaveClass(
    "primary",
    "wide",
  );
  expect(screen.getByRole("button", { name: "Delete" })).toHaveClass("danger");
  expect(screen.getByRole("button", { name: "Confirm delete" })).toHaveClass(
    "danger-solid",
  );
  expect(screen.getByRole("button", { name: "Save" })).not.toHaveAttribute(
    "color",
  );
});
