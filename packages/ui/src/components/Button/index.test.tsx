import { fireEvent, render, screen } from "@testing-library/react";
import { Pause } from "lucide-react";
import { createRef, type FormEvent } from "react";
import { expect, it, vi } from "vitest";
import { Button, IconButton } from "./index";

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
  view.rerender(<Button disabled loading={false} aria-label="Complete task" />);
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
  const variants = ["outlined", "dashed", "solid", "filled", "text"] as const;
  for (const color of colors) {
    for (const variant of variants) {
      const view = render(
        <Button color={color} variant={variant}>
          Action
        </Button>,
      );
      const button = screen.getByRole("button", { name: "Action" });
      expect(button).toHaveAttribute("data-button-color", color);
      expect(button).toHaveAttribute("data-button-variant", variant);
      expect(button).toBeEnabled();
      view.unmount();
    }
  }
});

it("preserves native refs, accessibility and form behavior", () => {
  const ref = createRef<HTMLButtonElement>();
  const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <Button ref={ref}>
        <span>Submit</span>
      </Button>
      <Button type="button" aria-pressed={true}>
        Toggle
      </Button>
    </form>,
  );
  const submit = screen.getByRole("button", { name: "Submit" });
  const toggle = screen.getByRole("button", { name: "Toggle" });
  expect(ref.current).toBe(submit);
  expect(submit).toHaveAttribute("aria-busy", "false");
  expect(submit.firstElementChild?.tagName).toBe("SPAN");
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(toggle).toHaveAttribute("aria-busy", "false");
  fireEvent.click(toggle);
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(submit);
  expect(onSubmit).toHaveBeenCalledOnce();
});

it("reports an unexpected rejection from a click handler", async () => {
  const error = new Error("Action failed");
  const report = vi.fn();
  vi.stubGlobal("reportError", report);
  try {
    render(<Button onClick={() => Promise.reject(error)}>Run</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledExactlyOnceWith(error),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("styles a text action without requiring callers to know CSS hooks", () => {
  render(
    <Button variant="text" className="inline-action">
      Details
    </Button>,
  );
  const action = screen.getByRole("button", { name: "Details" });
  expect(action).toHaveClass("text-button", "inline-action");
  expect(action).not.toHaveClass("icon-button");
});

it("keeps an icon action named and non-submitting when used in a form", () => {
  const submit = vi.fn((event: FormEvent) => event.preventDefault());
  const click = vi.fn();
  const ref = createRef<HTMLButtonElement>();
  const action = (loading: boolean) => (
    <form onSubmit={submit}>
      <IconButton
        ref={ref}
        aria-label="Pause"
        icon={<Pause data-testid="pause" />}
        loading={loading}
        onClick={click}
        className="toolbar"
      />
    </form>
  );
  const view = render(action(false));
  const button = screen.getByRole("button", { name: "Pause" });
  expect(ref.current).toBe(button);
  expect(button).toHaveClass("icon-button", "toolbar");
  expect(button).toContainElement(screen.getByTestId("pause"));
  fireEvent.click(button);
  expect(click).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  view.rerender(action(true));
  expect(button).toHaveAccessibleName("Pause");
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(screen.queryByTestId("pause")).not.toBeInTheDocument();
});
