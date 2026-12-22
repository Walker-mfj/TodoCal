import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { QueryProvider } from "../../../shared/components/QueryProvider";
import { useAutoHideSettings } from "./useAutoHideSettings";

it("shows the pending choice and returns to the latest account setting on failure", async () => {
  const pending = Promise.withResolvers<never>();
  const execute = vi.fn().mockReturnValue(pending.promise);
  const publishSettings = vi.fn();
  const onError = vi.fn();
  const { result, rerender } = renderHook(
    (revision: number) =>
      useAutoHideSettings({
        owner: "first",
        settings: { revision, autoHideRecurring: false },
        execute,
        publishSettings,
        onError,
      }),
    { wrapper: QueryProvider, initialProps: 3 },
  );
  act(() => result.current.save(true));
  await waitFor(() => expect(result.current.saving).toBe(true));
  rerender(4);
  expect(result.current.checked).toBe(true);
  expect(execute).toHaveBeenCalledWith("/settings", {
    method: "PATCH",
    body: { autoHideRecurring: true, expectedRevision: 3 },
    owner: "first",
    key: expect.any(String),
  });
  pending.reject(new Error("Could not save"));
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.checked).toBe(false);
  expect(onError).toHaveBeenCalledWith("Could not save");
  expect(publishSettings).not.toHaveBeenCalled();
});
