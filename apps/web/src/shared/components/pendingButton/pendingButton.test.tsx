import { fireEvent, render, screen } from "@testing-library/react";
import { Pause } from "lucide-react";
import { expect, it, vi } from "vitest";
import { PendingButton } from "./pendingButton";

it("keeps the full label, replaces the icon, and disables only while pending", () => {
  const onClick = vi.fn();
  const view = render(
    <PendingButton pending={false} icon={<Pause />} onClick={onClick}>
      Pause
    </PendingButton>,
  );
  const button = screen.getByRole("button", { name: "Pause" });
  expect(button).toHaveAttribute("aria-busy", "false");
  expect(button.querySelector(".lucide-pause")).not.toBeNull();
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  view.rerender(
    <PendingButton pending icon={<Pause />} onClick={onClick}>
      Pause
    </PendingButton>,
  );
  expect(button).toHaveAccessibleName("Pause");
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(button.querySelectorAll("svg")).toHaveLength(1);
  expect(button.querySelector(".lucide-loader-circle")).not.toBeNull();
  expect(button.querySelector(".lucide-pause")).toBeNull();
  fireEvent.click(button);
  expect(onClick).toHaveBeenCalledOnce();
  view.rerender(<PendingButton pending={false}>Pause</PendingButton>);
  expect(button).toBeEnabled();
  expect(button.querySelector("svg")).toBeNull();
});

it("preserves native button props and icon-only controls", () => {
  const view = render(
    <PendingButton
      pending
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
    <PendingButton pending={false} disabled aria-label="Complete task" />,
  );
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "false");
});
