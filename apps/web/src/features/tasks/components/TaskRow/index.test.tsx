import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskRow } from "./index";
it("preserves its completion name and compact control while exposing pending state", async () => {
  let finish!: () => void;
  const promise = new Promise<void>((r) => {
    finish = r;
  });
  render(
    <TaskRow
      task={
        {
          id: "task",
          title: "My task",
          status: "todo",
          priority: "medium",
        } as any
      }
      onOpen={vi.fn()}
      onComplete={() => promise}
    />,
  );
  const button = screen.getByRole("button", { name: "Complete My task" });
  expect(button).toHaveAttribute("aria-busy", "false");
  const initialClass = button.className;
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-busy", "true");
  expect(button).toHaveAccessibleName("Complete My task");
  expect(button).toBeDisabled();
  expect(button).toHaveClass("complete-button");
  expect(button.querySelector("svg")).toHaveStyle({
    width: "14px",
    height: "14px",
  });
  await act(async () => {
    finish();
    await promise;
  });
  expect(button).toHaveAttribute("aria-busy", "false");
  expect(button.className).toBe(initialClass);
  expect(button).toBeEnabled();
});

it.each([
  ["task list", true, false],
  ["live day details", false, false],
  ["historical day details", false, true],
] as const)(
  "shows the assigned group's name and color in %s",
  (_, summarizeSeries, historical) => {
    render(
      <TaskRow
        summarizeSeries={summarizeSeries}
        historical={historical}
        task={
          {
            id: "1",
            title: "Read",
            groupId: "books",
            status: "incomplete",
            priority: "low",
          } as any
        }
        groups={[
          { id: "books", name: "Reading", color: "#6091ab", revision: 1 },
        ]}
        onOpen={vi.fn()}
      />,
    );
    const label = screen.getByText("Reading");
    expect(label).toBeVisible();
    expect(label.querySelector("i")).toHaveStyle({
      backgroundColor: "#6091ab",
    });
  },
);
