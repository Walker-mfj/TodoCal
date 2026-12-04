import { it, expect, vi } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { Groups } from "./index";
import { ApiError } from "../../../../shared/api/apiClient";
it("preserves group draft and retry key only for its owner after expiration", async () => {
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(401, "Expired"))
    .mockResolvedValue({});
  const first = render(
    <Groups owner="A" groups={[]} execute={execute} disabled={false} />,
  );
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Private group" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));
  await screen.findByRole("alert");
  first.unmount();
  const other = render(
    <Groups owner="B" groups={[]} execute={execute} disabled={false} />,
  );
  expect(screen.getByLabelText("Group name")).toHaveValue("");
  other.unmount();
  render(<Groups owner="A" groups={[]} execute={execute} disabled={false} />);
  expect(screen.getByLabelText("Group name")).toHaveValue("Private group");
  fireEvent.click(screen.getByRole("button", { name: "Retry request" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(execute.mock.calls[1][1]).toEqual(execute.mock.calls[0][1]);
});

it.each([true, false])(
  "keeps the group save indicator until settlement (success: %s)",
  async (success) => {
    let settle!: () => void;
    const execute = vi.fn().mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          settle = () =>
            success ? resolve({}) : reject(new ApiError(400, "Save failed"));
        }),
    );
    render(
      <Groups
        owner="pending-group"
        groups={[
          {
            id: "group-a",
            name: "Group A",
            color: "#4169b1",
            revision: 1,
          },
        ]}
        execute={execute}
        disabled={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const save = screen.getByRole("button", { name: "Save group" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    fireEvent.click(save);
    expect(cancel).toBeDisabled();
    expect(save).toHaveAttribute("aria-busy", "true");
    expect(save.querySelector("svg")).not.toBeNull();
    fireEvent.click(cancel);
    expect(save).toHaveAttribute("aria-busy", "true");
    expect(screen.getByLabelText("Group name")).toHaveValue("Group A");
    await act(async () => settle());
    expect(save).toHaveAttribute("aria-busy", "false");
    expect(save.querySelector("svg")).toBeNull();
    if (success) {
      expect(
        screen.getByRole("button", { name: "Create group" }),
      ).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent("Save failed");
      expect(cancel).toBeEnabled();
    }
  },
);

it("distinguishes initial group loading, empty data and cached data", () => {
  const props = {
    owner: "group-loading",
    execute: vi.fn(),
    disabled: false,
  };
  const { rerender } = render(<Groups {...props} groups={undefined} loading />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading groups");
  expect(screen.queryByText("No groups yet.")).toBeNull();
  expect(screen.getByLabelText("Group name")).toBeInTheDocument();

  rerender(<Groups {...props} groups={[]} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText("No groups yet.")).toBeInTheDocument();

  const groups = [
    {
      id: "long-group",
      name: "a".repeat(100),
      color: "#4169b1",
      revision: 1,
    },
  ];
  rerender(<Groups {...props} groups={groups} loading />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText(groups[0].name)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Group name")).toHaveValue(groups[0].name);
  expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();

  rerender(
    <Groups {...props} groups={groups} error={new Error("Refresh failed")} />,
  );
  expect(screen.getByText(groups[0].name)).toBeInTheDocument();
  expect(screen.getByText("Refresh failed")).toBeInTheDocument();
});

it("does not show an empty state or skeleton when initial loading fails", () => {
  const props = {
    owner: "group-load-error",
    execute: vi.fn(),
    disabled: false,
  };
  const { rerender } = render(
    <Groups {...props} groups={undefined} error={new Error("Load failed")} />,
  );
  expect(screen.getByText("Load failed")).toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText("No groups yet.")).toBeNull();

  rerender(<Groups {...props} groups={undefined} disabled />);
  expect(screen.getByText("Group list is unavailable.")).toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
});
