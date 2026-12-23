import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTaskFilters } from "./useTaskFilters";

afterEach(() => {
  vi.useRealTimers();
});

it("displays typing immediately but commits one search and resets its cursor", () => {
  vi.useFakeTimers();
  const { result } = renderHook(useTaskFilters);
  act(() => result.current.setCursor("previous"));
  for (const letter of "account") {
    act(() => result.current.setSearch(result.current.search + letter));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current.params.has("search")).toBe(false);
    expect(result.current.cursor).toBe("previous");
  }
  expect(result.current.search).toBe("account");
  act(() => {
    vi.advanceTimersByTime(150);
  });
  expect(result.current.params.get("search")).toBe("account");
  expect(result.current.cursor).toBe("");
});
it("waits for composition and cancels a pending search on clear", () => {
  vi.useFakeTimers();
  const { result } = renderHook(useTaskFilters);
  act(() => {
    result.current.setComposing(true);
    result.current.setSearch("vie");
  });
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(result.current.params.has("search")).toBe(false);
  act(() => {
    result.current.setSearch("việc");
    result.current.setComposing(false);
  });
  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(result.current.params.get("search")).toBe("việc");
  act(() => result.current.setSearch("new"));
  act(() => result.current.clearTaskFilters());
  act(() => {
    vi.advanceTimersByTime(500);
  });
  expect(result.current.params.has("search")).toBe(false);
});
