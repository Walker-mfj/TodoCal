import { requiredAt } from "../../../../../tests/requiredAt";
import { beforeAll, it, expect, vi } from "vitest";
import {
  act,
  render as renderComponent,
  screen,
  within,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppDialogProvider } from "../../../../shared/components/AppDialog";
import { sessionStore } from "../../../../shared/utils/sessionStorage";
import { Groups } from "./index";
import { ApiError } from "../../../../shared/api/apiClient";
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
function render(element: ReactElement, client = new QueryClient()) {
  return renderComponent(element, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <AppDialogProvider>{children}</AppDialogProvider>
      </QueryClientProvider>
    ),
  });
}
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
  expect(requiredAt(execute.mock.calls, 1)[1]).toEqual(
    requiredAt(execute.mock.calls, 0)[1],
  );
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
            id: "696524b1-e2b3-4df7-a78a-f4db0a04786f",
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
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    await act(async () => settle());
    await waitFor(() => expect(save).toHaveAttribute("aria-busy", "false"));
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
      id: "26e6a159-c0aa-40e5-beb6-fdef34c83428",
      name: "a".repeat(100),
      color: "#4169b1",
      revision: 1,
    },
  ];
  rerender(<Groups {...props} groups={groups} loading />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByText(requiredAt(groups, 0).name)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  rerender(<Groups {...props} groups={groups} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText("Group name")).toHaveValue(
    requiredAt(groups, 0).name,
  );
  expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();

  rerender(
    <Groups {...props} groups={groups} error={new Error("Refresh failed")} />,
  );
  expect(screen.getByText(requiredAt(groups, 0).name)).toBeInTheDocument();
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

it.each(["before", "after"])(
  "clears a submitted create when reopening %s success",
  async (timing) => {
    let settle!: () => void;
    const execute = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    const owner = "create-" + timing;
    const client = new QueryClient();
    const element = (
      <Groups owner={owner} groups={[]} execute={execute} disabled={false} />
    );
    const first = render(element, client);
    fireEvent.change(screen.getByLabelText("Group name"), {
      target: { value: "Only once" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create group" }));
    await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
    first.unmount();
    if (timing === "before") {
      render(element, client);
      expect(
        screen.getByRole("button", { name: "Create group" }),
      ).toHaveAttribute("aria-busy", "true");
      expect(
        screen.queryByRole("button", { name: "Retry request" }),
      ).toBeNull();
    }
    await act(async () => settle());
    if (timing === "after") render(element, client);
    await waitFor(() =>
      expect(screen.getByLabelText("Group name")).toHaveValue(""),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create group" }));
    expect(execute).toHaveBeenCalledTimes(1);
  },
);

it("retains a replacement draft even when its field values match the submission", async () => {
  let settle!: () => void;
  const execute = vi.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        settle = resolve;
      }),
  );
  const owner = "newer-draft";
  const element = (
    <Groups owner={owner} groups={[]} execute={execute} disabled={false} />
  );
  const client = new QueryClient();
  const first = render(element, client);
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Same name" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  first.unmount();
  const formKey = `focus:form:${owner}:groups`;
  const submitted = JSON.parse(sessionStore.getItem(formKey)!);
  expect(submitted.submitted).toEqual(expect.any(String));
  sessionStore.setItem(
    formKey,
    JSON.stringify({ ...submitted, submitted: null }),
  );
  await act(async () => settle());
  render(element, client);
  expect(screen.getByLabelText("Group name")).toHaveValue("Same name");
});

it("retries the original delete without clearing an unrelated draft", async () => {
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Offline"))
    .mockResolvedValue({});
  const group = {
    id: "45a5d777-959c-491d-bce0-140229c69581",
    name: "Old group",
    color: "#112233",
    revision: 4,
  };
  const owner = "retry-delete";
  const element = (
    <Groups owner={owner} groups={[group]} execute={execute} disabled={false} />
  );
  const first = render(element);
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Unrelated group" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(await screen.findByRole("button", { name: "Delete group" }));
  await screen.findByRole("alert");
  first.unmount();
  render(
    <Groups
      owner={owner}
      groups={undefined}
      error={new Error("Group list unavailable")}
      execute={execute}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry group deletion" }));
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Retry group deletion" }),
    ).toBeNull(),
  );
  expect(execute).toHaveBeenCalledTimes(2);
  expect(requiredAt(execute.mock.calls, 0)).toEqual([
    "/groups/45a5d777-959c-491d-bce0-140229c69581",
    expect.objectContaining({
      method: "DELETE",
      body: { expectedRevision: 4 },
      key: expect.any(String),
    }),
  ]);
  expect(requiredAt(execute.mock.calls, 1)).toEqual(
    requiredAt(execute.mock.calls, 0),
  );
  expect(screen.getByLabelText("Group name")).toHaveValue("Unrelated group");
});

it("restores a conflict after navigation and reapplies using the latest revision", async () => {
  let fail!: () => void;
  const execute = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = () =>
            reject(new ApiError(409, "Changed", "revision_conflict"));
        }),
    )
    .mockResolvedValue({});
  const owner = "conflicted-group";
  const group = {
    id: "696524b1-e2b3-4df7-a78a-f4db0a04786f",
    name: "Old",
    color: "#112233",
    revision: 2,
  };
  const first = render(
    <Groups
      owner={owner}
      groups={[group]}
      execute={execute}
      disabled={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Mine" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save group" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  first.unmount();
  await act(async () => fail());
  const latest = { ...group, name: "Remote", revision: 3 };
  render(
    <Groups
      owner={owner}
      groups={[latest]}
      execute={execute}
      disabled={false}
    />,
  );
  expect(screen.getByLabelText("Group name")).toHaveValue("Mine");
  expect(screen.getByRole("button", { name: "Save group" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Retry request" })).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Reapply group changes" }),
  );
  expect(execute).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Save group" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  expect(requiredAt(execute.mock.calls, 1)[1].key).not.toBe(
    requiredAt(execute.mock.calls, 0)[1].key,
  );
  expect(requiredAt(execute.mock.calls, 1)[1].body).toEqual({
    name: "Mine",
    color: "#112233",
    expectedRevision: 3,
  });
});

it("clears a matching legacy draft after replaying its original key", async () => {
  const owner = "legacy-group";
  const body = { name: "Legacy group", color: "#123456" };
  sessionStore.setItem(
    `focus:command:${owner}:groups`,
    JSON.stringify({
      path: "/groups",
      options: { method: "POST", body, key: "legacy-group-key-0a1b" },
    }),
  );
  sessionStore.setItem(
    `focus:form:${owner}:groups`,
    JSON.stringify({ editing: null, ...body }),
  );
  const execute = vi.fn().mockResolvedValue({});
  render(
    <Groups owner={owner} groups={[]} execute={execute} disabled={false} />,
  );
  expect(screen.getByLabelText("Group name")).toHaveValue("Legacy group");
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry request" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Group name")).toHaveValue(""),
  );
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    "/groups",
    expect.objectContaining({
      method: "POST",
      key: "legacy-group-key-0a1b",
      body,
    }),
  );
});

it("restores a rejected create from its envelope and saves the corrected input with a fresh key", async () => {
  const owner = "rejected-create";
  const body = { name: "Invalid group", color: "#123456" };
  sessionStore.setItem(
    `focus:command:${owner}:groups`,
    JSON.stringify({
      schemaVersion: 1,
      status: "rejected",
      message: "Invalid group name",
      command: {
        owner,
        operation: "groups",
        path: "/groups",
        method: "POST",
        body,
        key: "rejected-group-key-0a1b",
      },
    }),
  );
  const execute = vi.fn().mockResolvedValue({});
  render(
    <Groups owner={owner} groups={[]} execute={execute} disabled={false} />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Invalid group name");
  expect(screen.getByRole("button", { name: "Create group" })).toBeDisabled();
  expect(screen.getByLabelText("Group name")).toHaveValue("Invalid group");
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Fixed group" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create group" }));
  await waitFor(() => expect(execute).toHaveBeenCalledTimes(1));
  expect(requiredAt(execute.mock.calls, 0)[1].body).toEqual({
    ...body,
    name: "Fixed group",
  });
  expect(requiredAt(execute.mock.calls, 0)[1].key).not.toBe(
    "rejected-group-key-0a1b",
  );
});

it("closes a pending confirmation with its Groups view and clears an older edit of a deleted group", async () => {
  const execute = vi.fn().mockResolvedValue({});
  const owner = "deleting-edited-group";
  const group = {
    id: "0054570a-702c-43cd-9dc0-49f9a8828d88",
    name: "Old name",
    color: "#112233",
    revision: 1,
  };
  const element = (
    <Groups owner={owner} groups={[group]} execute={execute} disabled={false} />
  );
  const view = render(element);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Old name");
  view.rerender(<div>Another page</div>);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(execute).not.toHaveBeenCalled();
  view.rerender(
    <Groups
      owner={owner}
      groups={[{ ...group, name: "Renamed", revision: 2 }]}
      execute={execute}
      disabled={false}
    />,
  );
  expect(screen.getByRole("button", { name: "Save group" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete group" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Group name")).toHaveValue(""),
  );
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    `/groups/${group.id}`,
    expect.objectContaining({
      method: "DELETE",
      body: { expectedRevision: 2 },
    }),
  );
});

it("blocks stale row actions during a list refresh and on failure while preserving drafts", async () => {
  const group = {
    id: "4ab7d162-cdf3-487b-b8bb-f8575274b073",
    name: "Old name",
    revision: 1,
    color: "#4169b1",
  };
  const onRefresh = vi.fn().mockResolvedValue({});
  const props = {
    owner: "stale-group-rows",
    execute: vi.fn().mockResolvedValue({}),
    disabled: false,
    onRefresh,
  };
  const view = render(<Groups {...props} groups={[group]} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "My draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  view.rerender(<Groups {...props} groups={[group]} loading />);
  expect(screen.getByRole("button", { name: "Delete group" })).toBeDisabled();
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Cancel",
    }),
  );
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save group" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Still editing" },
  });
  view.rerender(
    <Groups {...props} groups={[group]} error={new Error("Refresh failed")} />,
  );
  expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Edit" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save group" })).toBeDisabled();
  expect(screen.getByLabelText("Group name")).toHaveValue("Still editing");
  fireEvent.click(screen.getByRole("button", { name: "Refresh groups" }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  const latest = { ...group, name: "Latest", revision: 2 };
  view.rerender(<Groups {...props} groups={[latest]} />);
  expect(screen.getByLabelText("Group name")).toHaveValue("Still editing");
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.click(screen.getByRole("button", { name: "Save group" }));
  await waitFor(() =>
    expect(props.execute).toHaveBeenCalledExactlyOnceWith(
      `/groups/${group.id}`,
      expect.objectContaining({
        body: { name: "Latest", color: group.color, expectedRevision: 2 },
      }),
    ),
  );
});
