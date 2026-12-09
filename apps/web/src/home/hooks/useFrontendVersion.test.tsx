import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useFrontendVersion } from "./useFrontendVersion";

function mount() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(useFrontendVersion, { wrapper }) };
}
const focus = () => window.dispatchEvent(new Event("focus"));
const visibility = () => document.dispatchEvent(new Event("visibilitychange"));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("checks only on visible returns and shares pending work with cached data", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "current");
  const visible = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("hidden");
  const fetchVersion = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ buildId: "current" }))
    .mockImplementation(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetchVersion);
  const { client, result, rerender, unmount } = mount();
  focus();
  visibility();
  expect(fetchVersion).not.toHaveBeenCalled();
  visible.mockReturnValue("visible");
  visibility();
  await waitFor(() =>
    expect(client.getQueryData(["frontend-version"])).toBe("current"),
  );
  expect(result.current).toBe(false);
  vi.useFakeTimers();
  rerender();
  window.dispatchEvent(new Event("blur"));
  await client.invalidateQueries();
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(fetchVersion).toHaveBeenCalledTimes(1);
  focus();
  visibility();
  expect(fetchVersion).toHaveBeenCalledTimes(2);
  const signal = fetchVersion.mock.calls[1]?.[1]?.signal;
  expect(fetchVersion).toHaveBeenLastCalledWith("/version.json", {
    cache: "no-cache",
    signal,
  });
  expect(signal?.aborted).toBe(false);
  unmount();
  expect(signal?.aborted).toBe(true);
  focus();
  visibility();
  expect(fetchVersion).toHaveBeenCalledTimes(2);
});

it("keeps a known update through failed checks and clears it on a matching build", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "running");
  const fetchVersion = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ buildId: "rollback" }))
    .mockRejectedValueOnce(new TypeError("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response("broken JSON"))
    .mockResolvedValueOnce(Response.json({ buildId: " " }))
    .mockResolvedValueOnce(Response.json({ buildId: "running" }));
  vi.stubGlobal("fetch", fetchVersion);
  const { result, client } = mount();
  await waitFor(() => expect(result.current).toBe(true));
  for (let failure = 1; failure <= 4; failure++) {
    act(() => {
      focus();
    });
    await waitFor(() =>
      expect(client.getQueryState(["frontend-version"])?.errorUpdateCount).toBe(
        failure,
      ),
    );
    expect(result.current).toBe(true);
  }
  act(() => {
    focus();
  });
  await waitFor(() => expect(result.current).toBe(false));
});

it("skips requests without a compiled build ID", () => {
  vi.stubEnv("NEXT_PUBLIC_BUILD_ID", "");
  const fetchVersion = vi.fn();
  vi.stubGlobal("fetch", fetchVersion);
  const { result } = mount();
  focus();
  visibility();
  expect(fetchVersion).not.toHaveBeenCalled();
  expect(result.current).toBe(false);
});
