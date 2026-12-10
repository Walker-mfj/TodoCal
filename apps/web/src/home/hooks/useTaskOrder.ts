import { useMemo, useSyncExternalStore } from "react";
import type { Task } from "../../shared/api/domainTypes";
import {
  createSessionStore,
  sessionStore,
  readSessionJson,
} from "../../shared/utils/sessionStorage";

const store = createSessionStore(() => window.localStorage);
const storageKey = (owner: string) => `focus:${owner}:task-order`;

function parseOrder(raw: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(saved)
      ? [...new Set(saved.filter((id): id is string => typeof id === "string"))]
      : [];
  } catch {
    return [];
  }
}

export function useTaskOrder(owner: string) {
  const key = storageKey(owner);
  const raw = useSyncExternalStore(
    (notify) => store.subscribeKey(key, notify),
    () => store.getItem(key),
    () => null,
  );
  return useMemo(() => parseOrder(raw), [raw]);
}

export function saveOrder(owner: string, ids: string[]) {
  store.setItem(storageKey(owner), JSON.stringify(ids));
}

export function combinedOrder(
  order: string[],
  tasks: Task[],
  calendar: boolean,
) {
  const ids = tasks.map((task) =>
    calendar ? task.id : (task.seriesId ?? task.id),
  );
  if (!calendar) return [...new Set([...order, ...ids])];
  // Older backlog orders used one key for an entire recurring series.
  const saved = new Set(order);
  const occurrences = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.seriesId && saved.has(task.seriesId) && !saved.has(task.id)) {
      const group = occurrences.get(task.seriesId) ?? [];
      group.push(task.id);
      occurrences.set(task.seriesId, group);
    }
  }
  return [
    ...new Set([
      ...order.flatMap((id) => [id, ...(occurrences.get(id) ?? [])]),
      ...ids,
    ]),
  ];
}

// Keep the chosen slot with its scheduling command so a retry after reload
// uses the same order. Only a confirmed command changes the saved list.
const placementKey = (owner: string) => `focus:form:${owner}:backlog-placement`;

export function prepareBacklogPlacement(
  owner: string,
  command: string,
  tasks: Task[],
  task: Task,
  before: string | null,
) {
  const order = combinedOrder(
    parseOrder(store.getItem(storageKey(owner))),
    tasks,
    true,
  );
  sessionStore.setItem(
    placementKey(owner),
    JSON.stringify({ command, id: task.id, before, order }),
  );
}

export function confirmBacklogPlacement(owner: string, command: string) {
  const key = placementKey(owner);
  const placement = readSessionJson<{
    command: string;
    id: string;
    before: string | null;
    order: string[];
  }>(key);
  if (placement?.command !== command) return;
  sessionStore.removeItem(key);
  if (typeof placement.id !== "string" || !Array.isArray(placement.order))
    return;
  const current = parseOrder(store.getItem(storageKey(owner)));
  const ids = [...new Set([...current, ...placement.order])].filter(
    (id) => typeof id === "string" && id !== placement.id,
  );
  const index = placement.before === null ? -1 : ids.indexOf(placement.before);
  ids.splice(index < 0 ? ids.length : index, 0, placement.id);
  saveOrder(owner, ids);
}
