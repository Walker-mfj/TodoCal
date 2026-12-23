import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { DayGridEvent } from "./index";

it("mounts the current card when an overflow row becomes visible after a schedule change", async () => {
  function row(title: string) {
    return (
      <div
        className="fc-daygrid-event-harness"
        style={{ visibility: "hidden" }}
      >
        <DayGridEvent>
          <span>{title}</span>
        </DayGridEvent>
      </div>
    );
  }
  const view = render(row("Original"));
  expect(screen.queryByText("Original")).toBeNull();
  view.rerender(row("Updated"));
  expect(screen.queryByText("Updated")).toBeNull();
  const harness = view.container.querySelector<HTMLElement>(
    ".fc-daygrid-event-harness",
  )!;
  harness.style.visibility = "";
  expect(await screen.findByText("Updated")).toBeVisible();
  expect(screen.queryByText("Original")).toBeNull();
});

it("renders immediately in a popover without a day-grid harness", () => {
  render(
    <DayGridEvent>
      <span>More tasks</span>
    </DayGridEvent>,
  );
  expect(screen.getByText("More tasks")).toBeVisible();
});
