import { it, expect, vi } from "vitest";
import {
  renderHook,
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { useCommand } from "../shared/hooks/useCommand";
import { QueryProvider } from "../shared/components/QueryProvider";
import { Groups, TaskEditor } from "../features/tasks";

it("keeps exact uncertain command across remounts when storage writes exceed quota", async () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Lost response"))
    .mockResolvedValue({});
  const key = "focus:command:quota-owner:save";
  const first = renderHook(() => useCommand(execute, key));
  await act(async () => {
    await first.result.current.run("/tasks", "POST", { title: "Original" });
  });
  expect(first.result.current.busy).toBe(false);
  expect(first.result.current.uncertain).toBe(true);
  const original = structuredClone(execute.mock.calls[0]);
  first.unmount();
  const second = renderHook(() => useCommand(execute, key));
  expect(second.result.current.uncertain).toBe(true);
  await act(async () => {
    await second.result.current.run("/tasks", "POST", { title: "Changed" });
  });
  expect(execute.mock.calls[1]).toEqual(original);
  expect(second.result.current.uncertain).toBe(false);
  expect(second.result.current.busy).toBe(false);
});
function groupEditor(owner: string) {
  return (
    <Groups owner={owner} groups={[]} disabled={false} execute={vi.fn()} />
  );
}
it("retains account drafts when accessing sessionStorage itself is denied", () => {
  const deny = vi
    .spyOn(window, "sessionStorage", "get")
    .mockImplementation(() => {
      throw new DOMException("Denied", "SecurityError");
    });
  try {
    const first = render(groupEditor("denied-A"), { wrapper: QueryProvider });
    fireEvent.change(screen.getByLabelText("Group name"), {
      target: { value: "Private" },
    });
    first.unmount();
    const other = render(groupEditor("denied-B"), { wrapper: QueryProvider });
    expect(screen.getByLabelText("Group name")).toHaveValue("");
    other.unmount();
    render(groupEditor("denied-A"), { wrapper: QueryProvider });
    expect(screen.getByLabelText("Group name")).toHaveValue("Private");
  } finally {
    deny.mockRestore();
  }
});
it("does not turn successful saves into failures when storage removal is denied", async () => {
  vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  const execute = vi.fn().mockResolvedValue({});
  const saved = vi.fn();
  render(
    <TaskEditor
      owner="remove-owner"
      zone="UTC"
      groups={[]}
      disabled={false}
      execute={execute}
      onSaved={saved}
      onClose={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("Task title"), {
    target: { value: "Save me" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(screen.queryByText("Denied")).not.toBeInTheDocument();
});

it("resets form values on an account change without copying the former account draft", () => {
  const view = render(groupEditor("switch-A"), { wrapper: QueryProvider });
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Only A" },
  });
  view.rerender(groupEditor("switch-B"));
  expect(screen.getByLabelText("Group name")).toHaveValue("");
  expect(sessionStorage.getItem("focus:form:switch-B:groups")).toBeNull();
});

it("announces reload limitations accessibly when storage fails", async () => {
  const { Providers } = await import("./providers");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("{}", { status: 401 }),
  );
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Full", "QuotaExceededError");
  });
  render(<Providers>{groupEditor("warning")}</Providers>);
  fireEvent.change(screen.getByLabelText("Group name"), {
    target: { value: "Working" },
  });
  expect(await screen.findByRole("status")).toHaveTextContent(
    /reload|refresh/i,
  );
  expect(screen.getByLabelText("Group name")).toHaveValue("Working");
});
