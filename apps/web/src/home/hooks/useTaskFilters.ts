"use client";
import { useEffect, useState } from "react";

export function useTaskFilters() {
  const [filters, setFilters] = useState({
    search: "",
    group: "",
    priority: "",
    taskStatus: "incomplete",
    view: "all",
    cursor: "",
  });
  const [input, setSearch] = useState("");
  const [composing, setComposing] = useState(false);
  useEffect(() => {
    if (composing || input === filters.search) return;
    const commit = () =>
      setFilters((old) => ({ ...old, search: input, cursor: "" }));
    if (!input) {
      commit();
      return;
    }
    const timer = setTimeout(commit, 250);
    return () => clearTimeout(timer);
  }, [input, composing, filters.search]);
  const { search, group, priority, view, cursor } = filters;
  const status = filters.taskStatus;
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
  return {
    search: input,
    setSearch,
    setComposing,
    group,
    setGroup: (value: string) => changeFilter("group", value),
    priority,
    setPriority: (value: string) => changeFilter("priority", value),
    status,
    setStatus: (value: string) => changeFilter("taskStatus", value),
    view,
    setView: (value: string) => changeFilter("view", value),
    cursor,
    setCursor: (cursor: string) => setFilters((old) => ({ ...old, cursor })),
    hasTaskFilters: Boolean(
      search || group || priority || filters.taskStatus || view !== "all",
    ),
    clearTaskFilters: () => {
      setSearch("");
      setComposing(false);
      setFilters((old) => ({
        ...old,
        search: "",
        group: "",
        priority: "",
        taskStatus: "",
        view: "all",
        cursor: "",
      }));
    },
    params,
  };
}
