import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { Ring } from "./index";

it("sizes the ring independently of the exact ratio used for its color", () => {
  const ref = createRef<HTMLSpanElement>();
  const view = render(
    <Ring ref={ref} size="large" className="metric" value={50} ratio={49.95} />,
  );
  expect(ref.current).toHaveClass("progress-ring", "starting", "metric");
  expect(ref.current).toHaveAttribute("data-ring-size", "large");
  expect(ref.current).toHaveTextContent("50%");
  view.rerender(<Ring ref={ref} size="small" value={null} />);
  expect(ref.current).toHaveClass("small", "empty");
  expect(ref.current).toHaveTextContent("—");
});

it("only celebrates completion when the caller supplies a label", () => {
  const view = render(<Ring value={100} />);
  expect(screen.queryByText("✓")).not.toBeInTheDocument();
  view.rerender(<Ring value={100} completionLabel="Goal reached" />);
  expect(screen.getByLabelText("Goal reached")).toHaveTextContent("✓");
  view.rerender(<Ring value={80} completionLabel="Goal reached" />);
  expect(screen.queryByText("✓")).not.toBeInTheDocument();
});
