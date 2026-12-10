"use client";
import { useCallback, useState } from "react";
import type { Task } from "../../shared/api/domainTypes";

export function useTaskFilters(tasksPage: boolean) {
  const [filters, setFilters] = useState({
    search: "",
    group: "",
    priority: "",
    taskStatus: "incomplete",
    calendarStatus: "",
    view: "all",
    cursor: "",
  });
  const { search, group, priority, view, cursor } = filters;
  const statusKey = tasksPage ? "taskStatus" : "calendarStatus";
  const status = filters[statusKey];
  function changeFilter(
    key: Exclude<keyof typeof filters, "cursor">,
    value: string,
  ) {
    setFilters((old) =>
      old[key] === value ? old : { ...old, [key]: value, cursor: "" },
    );
  }
  const params = new URLSearchParams({
    limit: "100",
    groupSeries: "true",
    view,
    ...(search ? { search } : {}),
    ...(group ? { groupId: group } : {}),
    ...(priority ? { priority } : {}),
    ...(status ? { status } : {}),
    ...(cursor ? { cursor } : {}),
  });
  const filter = useCallback(
    (t: Task) =>
      (!search ||
        `${t.title} ${t.description}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (!group || (group === "none" ? !t.groupId : t.groupId === group)) &&
      (!priority || priority === t.priority) &&
      (!status || status === t.status),
    [search, group, priority, status],
  );
  return {
    search,
    setSearch: (value: string) => changeFilter("search", value),
    group,
    setGroup: (value: string) => changeFilter("group", value),
    priority,
    setPriority: (value: string) => changeFilter("priority", value),
    status,
    setStatus: (value: string) => changeFilter(statusKey, value),
    view,
    setView: (value: string) => changeFilter("view", value),
    cursor,
    setCursor: (cursor: string) => setFilters((old) => ({ ...old, cursor })),
    hasTaskFilters: Boolean(
      search || group || priority || filters.taskStatus || view !== "all",
    ),
    clearTaskFilters: () =>
      setFilters((old) => ({
        ...old,
        search: "",
        group: "",
        priority: "",
        taskStatus: "",
        view: "all",
        cursor: "",
      })),
    params,
    filter,
  };
}
