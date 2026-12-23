import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { ContentCard, CardHeading } from "./index";

it("keeps the original form layout and supports a named, full-width panel", () => {
  const ref = createRef<HTMLElement>();
  const view = render(<ContentCard>Preferences</ContentCard>);
  expect(screen.getByText("Preferences")).toHaveClass("settings-card");
  view.rerender(
    <ContentCard
      ref={ref}
      layout="panel"
      aria-label="Summary"
      className="report-card"
    >
      Transactions
    </ContentCard>,
  );
  const panel = screen.getByRole("region", { name: "Summary" });
  expect(panel).toBe(ref.current);
  expect(panel).toHaveClass("report-card");
  expect(panel).not.toHaveClass("settings-card");
  expect(panel).toHaveTextContent("Transactions");
});

it("keeps the heading and its controls together without imposing a title format", () => {
  render(
    <ContentCard layout="panel">
      <CardHeading wrap className="tools">
        <h2>Transactions</h2>
        <button>Sort</button>
      </CardHeading>
    </ContentCard>,
  );
  const group = screen.getByRole("heading", {
    name: "Transactions",
  }).parentElement;
  expect(group).toHaveClass("list-heading", "tools");
  expect(group).toContainElement(screen.getByRole("button", { name: "Sort" }));
});
