import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { useCalendarRange } from "./useCalendarRange";

const read = vi.hoisted(() => vi.fn());
vi.mock("../../auth/components/SessionProvider", () => ({
  useSession: () => ({ session: { user: { id: "owner" } }, read }),
  SessionProvider: vi.fn(),
}));

it("starts only the selected month immediately and reuses that request when the range changes", async () => {
  const week = { from: "2026-12-21", to: "2026-12-28" };
  const month = { from: "2026-11-30", to: "2027-01-11" };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const response = { days: [{ date: month.from }] };
  let finish!: (data: typeof response) => void;
  read.mockResolvedValueOnce({ days: [] }).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = renderHook(
    ({ range, enabled }) => useCalendarRange(range, enabled),
    {
      initialProps: { range: week, enabled: true },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() =>
    expect(view.result.current.calendar.isSuccess).toBe(true),
  );
  expect(read).toHaveBeenCalledTimes(1);
  view.result.current.loadMonth(week.from, week.to);
  expect(read).toHaveBeenCalledTimes(1);
  const path = "/calendar?from=2026-11-30&to=2027-01-11&compact=true";
  act(() => {
    view.result.current.loadMonth(month.from, month.to);
    expect(read).toHaveBeenLastCalledWith(
      path,
      expect.objectContaining({
        owner: "owner",
        signal: expect.any(AbortSignal),
      }),
    );
    view.result.current.loadMonth(month.from, month.to);
  });
  view.rerender({ range: month, enabled: true });
  await act(async () => finish(response));
  await waitFor(() =>
    expect(view.result.current.calendarDays).toEqual(response.days),
  );
  expect(client.getQueryData(["owner", "calendar", path])).toEqual(response);
  view.rerender({ range: week, enabled: false });
  view.result.current.loadMonth(month.from, month.to);
  expect(read).toHaveBeenCalledTimes(2);
  view.unmount();
  client.clear();
});
