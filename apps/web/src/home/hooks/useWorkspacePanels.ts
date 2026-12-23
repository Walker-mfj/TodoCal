"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { isCancelledError } from "@tanstack/react-query";
import type { CalendarDraft, CalendarSlot } from "../../features/calendar";
import { useFetchTask, type Draft } from "../../features/tasks";
import type { Task } from "../../shared/api/domainTypes";
import { errorMessage, type Execute } from "../../shared/api/apiClient";
import { useConfirm } from "../../shared/components/AppDialog";
import { sessionStore } from "../../shared/utils/sessionStorage";

type Panel =
  | { type: "new"; seed?: Partial<Draft> }
  | {
      type: "edit" | "detail";
      task: Task;
      historical?: boolean;
      seed?: Partial<Draft>;
    }
  | { type: "day"; date: string }
  | null;

export function useWorkspacePanels({
  owner,
  read,
  page,
  updatePage,
  setGroup,
  reportFrom,
  reportTo,
  setMessage,
  setSaveNotice,
}: {
  owner: string;
  read: Execute;
  page: string;
  updatePage: (page: string) => void;
  setGroup: (id: string) => void;
  reportFrom: string;
  reportTo: string;
  setMessage: (message: string) => void;
  setSaveNotice: (message: string) => void;
}) {
  const fetchTask = useFetchTask(owner, read);
  const confirm = useConfirm();
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [draftPreview, setDraftPreview] = useState<CalendarDraft | null>(null);
  const [editorState, setEditorState] = useState({
    dirty: false,
    blocked: false,
  });
  const [panel, updatePanel] = useState<Panel>(() =>
    sessionStore.getItem(`focus:draft:${owner}:new`) ? { type: "new" } : null,
  );
  const pendingTaskRead = useRef<Promise<Task> | null>(null);
  const setPanel = useCallback((next: Panel) => {
    pendingTaskRead.current = null;
    updatePanel(next);
  }, []);
  useEffect(
    () => () => {
      pendingTaskRead.current = null;
    },
    [],
  );
  const editingTaskId = panel?.type === "edit" ? panel.task.id : undefined;
  const onDraftChange = useCallback(
    (draft: Draft) => {
      // The preview only depends on the rendered event and its schedule.
      const {
        title,
        priority,
        scheduledDate,
        scheduledEndDate,
        startTime,
        endTime,
      } = draft;
      setDraftPreview((prev) => {
        if (
          prev &&
          prev.taskId === editingTaskId &&
          prev.draft.title === title &&
          prev.draft.priority === priority &&
          prev.draft.scheduledDate === scheduledDate &&
          prev.draft.scheduledEndDate === scheduledEndDate &&
          prev.draft.startTime === startTime &&
          prev.draft.endTime === endTime
        )
          return prev;
        return { draft, ...(editingTaskId && { taskId: editingTaskId }) };
      });
    },
    [editingTaskId],
  );
  const [selectedReportDate, setSelectedReportDate] = useState<string>();
  if (
    selectedReportDate &&
    (selectedReportDate < reportFrom || selectedReportDate >= reportTo)
  )
    setSelectedReportDate(reportFrom);
  if (
    page === "progress" &&
    panel?.type === "day" &&
    (panel.date < reportFrom || panel.date >= reportTo)
  )
    updatePanel({ type: "day", date: reportFrom });

  function closePanel() {
    setPanel(null);
    setDraftPreview(null);
    setEditorState({ dirty: false, blocked: false });
  }

  const open = async (next: Panel) => {
    pendingTaskRead.current = null;
    if (
      (panel?.type === "edit" || panel?.type === "new") &&
      editorState.dirty
    ) {
      if (
        !(await confirm("Unsaved changes will be discarded.", {
          title: "Discard unsaved changes?",
          confirmLabel: "Discard changes",
          destructive: true,
          cancelLabel: "Keep editing",
        }))
      )
        return;
    }
    if (panel?.type === "new" || panel?.type === "edit") {
      sessionStore.removeItem(
        `focus:draft:${owner}:${panel.type === "edit" ? panel.task.id : "new"}`,
      );
      setEditorState({ dirty: false, blocked: false });
    }
    if (next?.type === "day") setSelectedReportDate(next.date);
    setDraftPreview(null);
    setPanel(next);
    setSaveNotice("");
    setMessage("");
  };
  const openPanel = (next: Panel) => {
    open(next).catch((e) => setMessage(errorMessage(e)));
  };
  const navigate = async (next: string, groupId?: string) => {
    if (
      next !== page &&
      page === "settings" &&
      settingsDirty &&
      !(await confirm("Leaving Settings will discard your unsaved changes.", {
        title: "Leave without saving?",
        confirmLabel: "Discard and leave",
        cancelLabel: "Keep editing",
        destructive: true,
      }))
    )
      return;
    if (groupId !== undefined) setGroup(groupId);
    if (next === page) return;
    // Drafts remain recoverable, but editors belong to the page where they opened.
    closePanel();
    updatePage(next);
  };
  const setPage = (next: string, groupId?: string) => {
    navigate(next, groupId).catch((e) => setMessage(errorMessage(e)));
  };

  function scheduleDraft(seed: CalendarSlot) {
    if (panel?.type !== "new" && panel?.type !== "edit") {
      openPanel({ type: "new", seed });
      return;
    }
    if (editorState.blocked) {
      setMessage("Confirm the pending save before changing its schedule.");
      return;
    }
    setPanel({ ...panel, seed });
  }

  const openCurrent = async (
    id: string,
    type: "edit" | "detail" = "detail",
  ) => {
    // The original request identifies the selection across query cancellations.
    const request = fetchTask(id);
    pendingTaskRead.current = request;
    try {
      let attempt = request;
      let task: Task;
      for (;;) {
        try {
          task = await attempt;
          break;
        } catch (error) {
          if (pendingTaskRead.current !== request) return;
          if (!isCancelledError(error)) throw error;
          attempt = fetchTask(id);
        }
      }
      if (pendingTaskRead.current === request) await open({ type, task });
    } catch (e) {
      if (pendingTaskRead.current === request) setMessage(errorMessage(e));
    } finally {
      if (pendingTaskRead.current === request) pendingTaskRead.current = null;
    }
  };
  const restoredDrafts =
    typeof window === "undefined"
      ? []
      : sessionStore
          .keys()
          .filter(
            (k) => k.startsWith(`focus:draft:${owner}:`) && !k.endsWith(":new"),
          );

  function resumeDraft() {
    const id = restoredDrafts[0]?.split(":").pop();
    if (!id) return;
    return openCurrent(id, "edit");
  }

  async function discardDrafts() {
    pendingTaskRead.current = null;
    if (
      await confirm("Discard saved task drafts?", {
        title: "Discard drafts?",
        confirmLabel: "Discard drafts",
        destructive: true,
      })
    ) {
      restoredDrafts.forEach((key) => sessionStore.removeItem(key));
      setSaveNotice("Drafts discarded.");
    }
  }

  async function confirmSignOut() {
    if (!settingsDirty && !editorState.dirty && !restoredDrafts.length)
      return true;
    return confirm("Sign out and discard your saved drafts?", {
      title: "Sign out?",
      confirmLabel: "Sign out",
      destructive: true,
    });
  }

  return {
    panel,
    openPanel,
    closePanel,
    openCurrent,
    setPage,
    selectedReportDate,
    setSettingsDirty,
    setEditorState,
    draftBlocked: editorState.blocked,
    draftPreview:
      (panel?.type === "new" && !draftPreview?.taskId) ||
      (panel?.type === "edit" && panel.task.id === draftPreview?.taskId)
        ? draftPreview
        : null,
    onDraftChange,
    scheduleDraft,
    hasSavedDraft: restoredDrafts.length > 0,
    resumeDraft,
    discardDrafts,
    confirmSignOut,
  };
}
