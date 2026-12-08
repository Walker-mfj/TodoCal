"use client";
import { useEffect, useState } from "react";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import { draftFromTask } from "../utils/taskPayload";
import type { Draft } from "../types/taskTypes";
import type { Task } from "../../../shared/api/domainTypes";
import type { CommandSlot } from "../../../shared/hooks/useDurableMutation";
export type DraftSnapshot = {
  draft: Draft;
  baseline: Draft;
  baseRevision?: number | undefined;
  seriesRevision: number | null;
};
type StoredDraft = DraftSnapshot & { pending?: unknown; submitted?: string };
function storedDraft(key: string): StoredDraft | null {
  const raw = sessionStore.getItem(key);
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (typeof value?.draft?.title !== "string")
    throw Error("Invalid saved draft");
  return value;
}
// Keep the recovery request inside the editor draft so that restoring or
// explicitly discarding a draft remains one storage operation on older drafts too.
function draftCommandSlot(key: string, snapshot: DraftSnapshot): CommandSlot {
  return {
    key,
    read: () => {
      try {
        const pending = storedDraft(key)?.pending;
        return pending == null ? null : JSON.stringify(pending);
      } catch {
        return `Invalid saved draft: ${sessionStore.getItem(key)}`;
      }
    },
    write: (value, newCommand) => {
      const current = storedDraft(key);
      sessionStore.setItem(
        key,
        JSON.stringify({
          ...(current ?? snapshot),
          ...(newCommand ? { submitted: fingerprint(snapshot.draft) } : {}),
          pending: JSON.parse(value),
        }),
      );
    },
    remove: () => {
      let current;
      try {
        current = storedDraft(key);
      } catch {
        sessionStore.removeItem(key);
        return;
      }
      if (current) {
        delete current.pending;
        delete current.submitted;
        sessionStore.setItem(key, JSON.stringify(current));
      }
    },
  };
}
export function finishSubmittedDraft(
  key: string,
  matchesLegacy: (snapshot: DraftSnapshot) => boolean,
) {
  const current = storedDraft(key);
  if (!current) return;
  const matches =
    current.submitted === undefined
      ? matchesLegacy(current)
      : current.submitted === fingerprint(current.draft);
  if (matches) sessionStore.removeItem(key);
}

export function useTaskDraft({
  owner,
  task,
  zone,
  seed,
  defaultFocusMinutes,
}: {
  owner: string;
  task?: Task | undefined;
  zone: string;
  seed?: Partial<Draft> | undefined;
  defaultFocusMinutes: number;
}) {
  const storageKey = `focus:draft:${owner}:${task?.id || "new"}`;
  const [saved] = useState(() => {
    try {
      return storedDraft(storageKey);
    } catch {
      return null;
    }
  });
  const [baseline, setBaseline] = useState<Draft>(
    () =>
      saved?.baseline ??
      (task
        ? {
            ...draftFromTask(task, zone),
            ...(task.estimatedPomodoros && !task.focusMinutes
              ? { focusMinutes: String(defaultFocusMinutes) }
              : {}),
          }
        : { title: "", ...seed }),
  );
  const [draft, setDraft] = useState<Draft>(() => {
    if (!saved?.draft) return baseline;
    if (task || !seed || saved.pending) return saved.draft;
    return {
      ...saved.draft,
      scheduledDate: seed.scheduledDate || "",
      scheduledEndDate: seed.scheduledEndDate || "",
      startTime: seed.startTime || "",
      endTime: seed.endTime || "",
    };
  });
  const [planFocus, setPlanFocus] = useState(
    saved?.draft
      ? Boolean(saved.draft.estimatedPomodoros)
      : Boolean(task?.estimatedPomodoros || seed?.estimatedPomodoros),
  );
  const [baseRevision] = useState(saved?.baseRevision ?? task?.revision);
  const [seriesRevision, setSeriesRevision] = useState<number | null>(
    saved?.seriesRevision ?? null,
  );
  const dirty = fingerprint(draft) !== fingerprint(baseline);
  const slot = draftCommandSlot(storageKey, {
    draft,
    baseRevision,
    baseline,
    seriesRevision,
  });
  useEffect(() => {
    // Keep the exact submitted input. A conflict still allows editing the
    // draft while its command stays available for explicit discard.
    let current;
    try {
      current = storedDraft(storageKey);
    } catch {
      return;
    }
    if (current?.pending) {
      const pending = current.pending;
      if (
        typeof pending === "object" &&
        "status" in pending &&
        pending.status === "conflict" &&
        fingerprint(draft) !== fingerprint(current.draft)
      ) {
        sessionStore.setItem(
          storageKey,
          JSON.stringify({
            ...current,
            draft,
            baseline,
            baseRevision,
            seriesRevision,
          }),
        );
      }
      return;
    }
    if (!dirty) {
      sessionStore.removeItem(storageKey);
      return;
    }
    sessionStore.setItem(
      storageKey,
      JSON.stringify({
        draft,
        baseRevision,
        baseline,
        seriesRevision,
      }),
    );
  }, [draft, baseRevision, baseline, storageKey, dirty, seriesRevision]);

  return {
    draft,
    setDraft,
    baseline,
    setBaseline,
    planFocus,
    setPlanFocus,

    baseRevision,
    slot,
    seriesRevision,
    setSeriesRevision,
    storageKey,
    dirty,
  };
}

function fingerprint(draft: Draft) {
  const normalized = {
    ...draft,
    priority: draft.priority || "medium",
    cadence: draft.cadence || "none",
  };
  return JSON.stringify(
    Object.entries(normalized)
      .filter(
        ([key, value]) =>
          value !== undefined &&
          value !== "" &&
          !(key === "intervalDays" && normalized.cadence !== "interval"),
      )
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}
