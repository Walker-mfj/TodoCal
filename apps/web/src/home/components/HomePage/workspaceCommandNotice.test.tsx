import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/apiClient";
import { ToastProvider } from "../../../shared/components/Toast";
import { useMutation } from "@tanstack/react-query";
import { taskMutationOptions } from "../../../features/tasks";
import { QueryProvider } from "../../../shared/components/QueryProvider";
import type { Execute } from "../../../shared/api/apiClient";
import { WorkspaceCommandNotice } from "./workspaceCommandNotice";

function Harness({
  execute,
  onSuccess,
}: {
  execute: Execute;
  onSuccess?: () => void;
}) {
  const mutation = useMutation(
    taskMutationOptions("owner", "completion", execute),
  );
  return (
    <ToastProvider>
      <button
        onClick={() =>
          mutation.mutate({
            path: "/tasks/a/completion",
            method: "POST",
            body: { complete: true },
            key: crypto.randomUUID(),
          })
        }
      >
        Complete task
      </button>
      <WorkspaceCommandNotice
        message=""
        mutation={mutation}
        connected
        onRetry={() => {
          if (mutation.variables)
            mutation.mutate(
              { ...mutation.variables, retry: true },
              onSuccess ? { onSuccess } : undefined,
            );
        }}
        onDismiss={() => {}}
      />
    </ToastProvider>
  );
}

it.each([true, false])(
  "keeps workspace retry feedback until settlement (success: %s)",
  async (success) => {
    let settle!: () => void;
    const execute = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(500, "Original failure"))
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            settle = () =>
              success ? resolve({}) : reject(new ApiError(500, "Retry failed"));
          }),
      );
    const onSuccess = vi.fn();
    render(<Harness execute={execute} onSuccess={onSuccess} />, {
      wrapper: QueryProvider,
    });
    fireEvent.click(screen.getByRole("button", { name: "Complete task" }));
    await screen.findByText("Original failure");
    expect(
      screen.queryByRole("button", { name: "Dismiss notification" }),
    ).toBeNull();
    const retry = screen.getByRole("button", { name: "Retry request" });
    expect(retry).toHaveAttribute("aria-busy", "false");
    fireEvent.click(retry);
    const pending = await screen.findByRole("status");
    expect(pending).toHaveTextContent("Confirming the previous request…");
    const pendingButton = screen.getByRole("button", { name: "Retry request" });
    expect(pendingButton).toBeDisabled();
    expect(pendingButton).toHaveAttribute("aria-busy", "true");
    expect(pendingButton.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("Original failure")).toBeNull();
    expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0]);
    await act(async () => settle());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    if (success) {
      expect(onSuccess).toHaveBeenCalledOnce();
      expect(
        screen.queryByRole("button", { name: "Retry request" }),
      ).toBeNull();
    } else {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Retry failed",
      );
      const retryAgain = screen.getByRole("button", { name: "Retry request" });
      expect(retryAgain).toBeEnabled();
      expect(retryAgain).toHaveAttribute("aria-busy", "false");
      expect(retryAgain.querySelector("svg")).toBeNull();
      expect(onSuccess).not.toHaveBeenCalled();
    }
  },
);

it("shows each retry after an earlier pending toast was dismissed", async () => {
  let settle!: (success: boolean) => void;
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(500, "Failure"))
    .mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          settle = (success) =>
            success ? resolve({}) : reject(new ApiError(500, "Failure"));
        }),
    );
  render(<Harness execute={execute} />, { wrapper: QueryProvider });
  fireEvent.click(screen.getByRole("button", { name: "Complete task" }));
  await screen.findByText("Failure");
  for (let attempt = 0; attempt < 3; attempt++) {
    fireEvent.click(screen.getByRole("button", { name: "Retry request" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Confirming the previous request…",
    );
    const retry = screen.getByRole("button", { name: "Retry request" });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute("aria-busy", "true");
    expect(retry.querySelector("svg")).not.toBeNull();
    expect(execute.mock.calls[attempt + 1]).toEqual(execute.mock.calls[0]);
    if (attempt < 2) {
      fireEvent.click(
        screen.getByRole("button", { name: "Dismiss notification" }),
      );
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      await act(async () => settle(false));
      expect(await screen.findByRole("alert")).toHaveTextContent("Failure");
    } else {
      await act(async () => settle(true));
      await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
      expect(screen.queryByRole("alert")).toBeNull();
    }
  }
});
