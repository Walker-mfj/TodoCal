import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Task } from "../../shared/api/domainTypes";
import { useTaskFilters } from "./useTaskFilters";

it("clears every calendar filter and pagination while retaining the task list view", () => {
  const { result } = renderHook(() => useTaskFilters());
  act(() => {
    result.current.setSearch("missing");
    result.current.setGroup("another-group");
    result.current.setPriority("high");
    result.current.setStatus("complete");
    result.current.setView("upcoming");
    result.current.setCursor("next-page");
  });
  const task = {
    title: "Evening task",
    priority: "medium",
    status: "incomplete",
  } as Task;
  expect(result.current.filter(task)).toBe(false);
  act(() => result.current.clearFilters());
  expect(result.current.filter(task)).toBe(true);
  expect(result.current).toMatchObject({
    search: "",
    group: "",
    priority: "",
    status: "",
    cursor: "",
    view: "upcoming",
  });
});
