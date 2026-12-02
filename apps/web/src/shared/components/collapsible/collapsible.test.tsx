import { fireEvent, render, screen } from "@testing-library/react";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { Collapsible } from "./collapsible";

it("preserves native details, summary, ref and default open", () => {
  const ref = createRef<HTMLDetailsElement>();
  const change = vi.fn();
  render(
    <Collapsible
      ref={ref}
      summary="More information"
      defaultOpen
      onOpenChange={change}
      className="custom"
    >
      <p>Details</p>
    </Collapsible>,
  );
  const details = ref.current!;
  expect(details.tagName).toBe("DETAILS");
  expect(details.firstElementChild?.tagName).toBe("SUMMARY");
  expect(details).toHaveClass("custom");
  expect(details.open).toBe(true);
  details.open = false;
  fireEvent(details, new Event("toggle"));
  expect(change).toHaveBeenCalledWith(false);
  expect(details.open).toBe(false);
});

it("reports native toggles and respects controlled state", () => {
  const change = vi.fn();
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <Collapsible
        summary={<span>Tasks (2)</span>}
        open={open}
        onOpenChange={(next) => {
          change(next);
          setOpen(next);
        }}
      >
        Content
      </Collapsible>
    );
  }
  render(<Example />);
  const details = screen.getByText("Tasks (2)").closest("details")!;
  expect(details.open).toBe(false);
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(change).toHaveBeenCalledWith(true);
  expect(details.open).toBe(true);
});

it("does not change a controlled value without caller approval", () => {
  const change = vi.fn();
  render(
    <Collapsible summary="Locked" open={false} onOpenChange={change}>
      Content
    </Collapsible>,
  );
  const details = screen.getByText("Locked").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  expect(change).toHaveBeenCalledWith(true);
  expect(details.open).toBe(false);
});
