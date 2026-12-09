"use client";
import { useCallback, useState } from "react";
import type { Task } from "../../shared/api/domainTypes";

export function useTaskFilters() {
  const [filters, setFilters] = useState({
    search: "",
    group: "",
    priority: "",
    status: "",
    view: "all",
    cursor: "",
  });
  const { search, group, priority, status, view, cursor } = filters;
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
  const clearFilters = useCallback(() => {
    setFilters((old) => ({
      ...old,
      search: "",
      group: "",
      priority: "",
      status: "",
      cursor: "",
    }));
  }, []);
  return {
    clearFilters,
    search,
    setSearch: (value: string) => changeFilter("search", value),
    group,
    setGroup: (value: string) => changeFilter("group", value),
    priority,
    setPriority: (value: string) => changeFilter("priority", value),
    status,
    setStatus: (value: string) => changeFilter("status", value),
    view,
    setView: (value: string) => changeFilter("view", value),
    cursor,
    setCursor: (cursor: string) => setFilters((old) => ({ ...old, cursor })),
    params,
    filter,
  };
}
