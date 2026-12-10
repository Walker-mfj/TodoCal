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

it("offers hide for unscheduled tasks and show in the hidden list", () => {
  const visibility = vi.fn().mockResolvedValue(undefined);
  const props = {
    task: {
      id: "past",
      title: "Walk",
      status: "incomplete",
      priority: "low",
    } as any,
    onOpen: vi.fn(),
    setListVisibility: visibility,
  };
  const { rerender } = render(<TaskRow {...props} />);
  const hide = screen.getByRole("button", { name: "Hide Walk" });
  expect(hide).toHaveAttribute("title", "Hide from task list");
  fireEvent.click(hide);
  expect(visibility).toHaveBeenCalledWith(props.task, true);
  rerender(<TaskRow key="hidden" {...props} hiddenView />);
  const show = screen.getByRole("button", { name: "Show Walk" });
  expect(show).toHaveAttribute("title", "Show in task list");
  fireEvent.click(show);
  expect(visibility).toHaveBeenCalledWith(props.task, false);
});
