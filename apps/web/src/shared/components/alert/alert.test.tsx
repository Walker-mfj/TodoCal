import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it, vi } from "vitest";
import { Button } from "../button/button";
import { Alert } from "./alert";

it("keeps tones independent from announcement policy", () => {
  render(
    <>
      <Alert tone="error">Static error</Alert>
      <Alert tone="info">Static information</Alert>
      <Alert tone="warning" role="alert">
        Urgent warning
      </Alert>
      <Alert tone="success" role="status" showIcon>
        Saved
      </Alert>
    </>,
  );
  expect(screen.getByText("Static error")).toHaveClass("error");
  expect(screen.getByText("Static information")).toHaveClass("notice");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert")).toHaveTextContent("Urgent warning");
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("Saved");
  const icon = status.querySelector("svg");
  expect(icon).toHaveAttribute("aria-hidden", "true");
});

it("supports native hosts, refs and compact field errors", () => {
  const ref = createRef<HTMLSpanElement>();
  render(
    <Alert
      as="span"
      tone="error"
      variant="field"
      id="field-error"
      role="alert"
      ref={ref}
      className="custom"
    >
      Required
    </Alert>,
  );
  const alert = screen.getByRole("alert");
  expect(ref.current).toBe(alert);
  expect(alert.tagName).toBe("SPAN");
  expect(alert).toHaveAttribute("id", "field-error");
  expect(alert).toHaveClass("error", "field-error", "custom");
});

it("preserves caller-owned retry actions without creating another alert", () => {
  const retry = vi.fn();
  const ref = createRef<HTMLDivElement>();
  render(
    <Alert as="div" tone="info" ref={ref} className="conflict">
      <p>Your draft is kept.</p>
      <Button type="button" onClick={retry}>
        Retry
      </Button>
    </Alert>,
  );
  expect(ref.current).toHaveClass("notice", "conflict");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
