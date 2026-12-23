import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LoadingIndicator } from "./index";
it("is decorative beside existing labels and accessible when standalone", () => {
  const { container, rerender } = render(<LoadingIndicator size={24} />);
  expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect((container.querySelector("svg") as SVGElement).style.width).toBe(
    "24px",
  );
  rerender(<LoadingIndicator label="Saving changes" />);
  expect(screen.getByRole("status").textContent).toBe("Saving changes");
});

it("renders visible text beside the decorative spinner", () => {
  render(<LoadingIndicator text="Saving changes" />);
  expect(screen.getByText("Saving changes")).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
});
