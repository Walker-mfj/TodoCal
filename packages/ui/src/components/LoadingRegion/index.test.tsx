import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LoadingSummary } from "./index";

it("announces the caller's label outside the busy two-line skeleton", () => {
  const { container } = render(
    <LoadingSummary label="Checking this device…" />,
  );
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("Checking this device…");
  const busy = container.querySelector('[aria-busy="true"]');
  expect(busy).not.toContainElement(status);
  const bars = busy?.querySelectorAll('[aria-hidden="true"]');
  expect(bars).toHaveLength(2);
  expect(bars?.[0]).toHaveStyle({ width: "70%", height: "20px" });
  expect(bars?.[1]).toHaveStyle({ width: "95%", height: "14px" });
});
