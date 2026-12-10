"use client";
import { LoadingIndicator } from "../../../shared/components/LoadingIndicator";
import { Button } from "../../../shared/components/Button";

import { ToastProvider, ToastNotice } from "../../../shared/components/Toast";
import type { CalendarDraft } from "../../../features/calendar";
import { useConfirm } from "../../../shared/components/AppDialog";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DateTime } from "luxon";
import { useDayReport, type PeriodReport } from "../../../features/analytics";
import { useFocus } from "../../../features/focus";
import { FloatingFocus } from "../../../features/focus";
import { TimerPanel, TimerRecoveryActions } from "../../../features/focus";
import { useSession } from "../../../features/auth";
import { ownedQueryOptions, useOwnedQuery } from "../../../features/auth";
import { AuthScreen } from "../../../features/auth";
import { TaskEditor } from "../../../features/tasks";
import { RecoveryToast, type RecoveryItem } from "../../../features/tasks";
import { TaskDetail } from "../../../features/tasks";
import { Groups } from "../../../features/tasks";
import { SettingsForm } from "../../../features/settings";
import { DailyProgress, Calendar } from "../../../features/calendar";
import { useToday } from "../../../shared/hooks/useToday";
import { useDayRollover } from "../../hooks/useDayRollover";
import { type Draft } from "../../../features/tasks";
import {
  type Task,
  type Group,
  type Settings,
  type CalendarRange,
} from "../../../shared/api/domainTypes";
import {
  errorMessage,
  isDefinitiveRejection,
} from "../../../shared/api/apiClient";
import { useSchedule } from "../../../features/calendar";
import { ScheduleScopeDialog } from "../../../features/calendar";
import { UndoToast } from "../../../features/calendar";
import {
  isCancelledError,
  useMutation,
  useQueryClient,
  useIsMutating,
} from "@tanstack/react-query";
import { taskMutationOptions, type TaskWrite } from "../../../features/tasks";
import { WorkspaceSidebar } from "../WorkspaceSidebar";
import { WorkspaceCommandNotice } from "./workspaceCommandNotice";
import { WorkspaceLayout, WorkspaceMain } from "../WorkspaceLayout";
import { WorkspaceHeading } from "../WorkspaceHeading";
import { TaskFilters } from "../TaskFilters";
import {
  confirmBacklogPlacement,
  prepareBacklogPlacement,
} from "../../hooks/useTaskOrder";
import { TaskListPanel } from "../TaskListPanel";
import { ProgressPanel } from "../ProgressPanel";
import { DayDetailPanel } from "../DayDetailPanel";
import { CalendarWorkspace } from "../CalendarWorkspace";
import { useBacklog } from "../../hooks/useBacklog";
import { useWorkspaceNavigation } from "../../hooks/useWorkspaceNavigation";
import { useTaskFilters } from "../../hooks/useTaskFilters";
import { TimezoneGate } from "./timezoneGate";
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
export default function HomePage() {
  const { session, loading } = useSession();
  if (loading || !session) return <AuthScreen />;
  return (
    <ToastProvider key={session.user.id}>
      <TimezoneGate>
        <AccountWorkspace />
      </TimezoneGate>
    </ToastProvider>
  );
}
function AccountWorkspace() {
  const confirm = useConfirm();
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [draftPreview, setDraftPreview] = useState<CalendarDraft | null>(null);
  const [editorState, setEditorState] = useState({
    dirty: false,
    blocked: false,
  });
  const {
    session,
    connected,
    execute,
    read,
    refresh,
    publishSettings,
    logout,
  } = useSession();
  const account = session!;
  const focus = useFocus();
  const {
    page,
    updatePage,
    showFocus,
    setShowFocus,
    sidebarCollapsed,
    toggleSidebar,
  } = useWorkspaceNavigation(account.user.id);
  const [focusHidden, setFocusHidden] = useState(false);
  const [focusTask, setFocusTask] = useState<Task | null>(null);
  const date = useToday(account.settings.timezone);
  useDayRollover(account.user.id, date);
  const [panel, updatePanel] = useState<Panel>(() =>
    sessionStore.getItem(`focus:draft:${account.user.id}:new`)
      ? { type: "new" }
      : null,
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
  const [message, setMessage] = useState("");
  const {
    search,
    setSearch,
    group,
    setGroup,
    priority,
    setPriority,
    status,
    setStatus,
    view,
    setView,
    cursor,
    setCursor,
    params,
    clearTaskFilters,
    hasTaskFilters,
  } = useTaskFilters();
  const editingTaskId = panel?.type === "edit" ? panel.task.id : undefined;
  const onDraftChange = useCallback(
    (draft: Draft) => {
      setDraftPreview({
        draft,
        ...(editingTaskId && { taskId: editingTaskId }),
      });
    },
    [editingTaskId],
  );
  const [recovery, setRecovery] = useState<RecoveryItem | null>(null);
  const [saveNotice, setSaveNotice] = useState("");
  const [range, setRange] = useState(() => ({
    from: DateTime.fromISO(date).startOf("week").toISODate()!,
    to: DateTime.fromISO(date).startOf("week").plus({ weeks: 1 }).toISODate()!,
  }));
  const [period, setPeriod] = useState<"week" | "month">("week"),
    [periodDate, setPeriodDate] = useState(date);
  const [selectedReportDate, setSelectedReportDate] = useState<string>();
  const periodStart = DateTime.fromISO(periodDate).startOf(period);
  const reportFrom = periodStart.toISODate()!,
    reportTo = periodStart
      .plus(period === "week" ? { weeks: 1 } : { months: 1 })
      .toISODate()!;
  const report = useOwnedQuery<PeriodReport>(
    "period",
    `/reports/period?period=${period}&date=${periodDate}`,
    page === "progress",
  );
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
  const calendar = useOwnedQuery<CalendarRange>(
    "calendar",
    `/calendar?from=${page === "progress" ? reportFrom : range.from}&to=${page === "progress" ? reportTo : range.to}`,
  );
  const calendarDays = useMemo(
    () => [
      ...(calendar.data?.days ?? []),
      ...(calendar.data?.overlappingHistory ?? []),
    ],
    [calendar.data?.days, calendar.data?.overlappingHistory],
  );
  const groups = useOwnedQuery<{ items: Group[] }>("groups", "/groups");
  const todayReport = useDayReport(
    page === "tasks" || page === "calendar" ? date : null,
  );
  const day = useDayReport(panel?.type === "day" ? panel.date : null);
  const tasks = useOwnedQuery<{ items: Task[]; nextCursor: string | null }>(
    "tasks",
    `/tasks?${params}`,
    page === "tasks",
    account.settings.autoHideRecurring ? 60_000 : false,
  );
  const checkForTasks =
    page === "tasks" &&
    hasTaskFilters &&
    tasks.data?.items.length === 0 &&
    !tasks.error;
  const anyTask = useOwnedQuery<{ items: Task[] }>(
    "tasks",
    "/tasks?limit=1",
    checkForTasks,
  );
  const [calendarDragTask, setCalendarDragTask] = useState<Task | null>(null);
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const unscheduled = useBacklog(unscheduledOpen);
  const client = useQueryClient();
  const autoHide = useMutation({
    mutationFn: (checked: boolean) =>
      execute<Settings>("/settings", {
        method: "PATCH",
        body: {
          autoHideRecurring: checked,
          expectedRevision: account.settings.revision,
        },
        key: crypto.randomUUID(),
        owner: account.user.id,
      }),
    onSuccess: (saved) => publishSettings(account.user.id, saved),
    onError: (error) => setMessage(errorMessage(error)),
  });
  const completionOptions = taskMutationOptions(
    account.user.id,
    "completion",
    execute,
  );
  const completion = useMutation(completionOptions);
  const completing =
    useIsMutating({ mutationKey: completionOptions.mutationKey }) > 0;
  const unconfirmed =
    completion.isError && !isDefinitiveRejection(completion.error);
  const scheduling = useSchedule((key) =>
    confirmBacklogPlacement(account.user.id, key),
  );
  const setRangeStable = useCallback(
    (from: string, to: string) =>
      setRange((r) => (r.from === from && r.to === to ? r : { from, to })),
    [],
  );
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
        `focus:draft:${account.user.id}:${panel.type === "edit" ? panel.task.id : "new"}`,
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
    setPanel(null);
    setDraftPreview(null);
    setEditorState({ dirty: false, blocked: false });
    updatePage(next);
  };
  const setPage = (next: string, groupId?: string) => {
    navigate(next, groupId).catch((e) => setMessage(errorMessage(e)));
  };
  const submitCompletion = (write: TaskWrite) => {
    if (
      !connected ||
      client.isMutating({ mutationKey: completionOptions.mutationKey })
    )
      return;
    return completion
      .mutateAsync(write, {
        onSuccess: (result) => {
          setPanel(null);
          const task = result as Task;
          if (page === "tasks" && task?.status === "complete")
            setRecovery({
              kind: "completion",
              id: task.id,
              revision: task.revision,
            });
        },
      })
      .catch(() => {
        // WorkspaceCommandNotice renders the mutation error and explicit retry.
      });
  };
  const complete = (task: Task) => {
    if (unconfirmed) return;
    return submitCompletion({
      path: `/tasks/${task.id}/completion`,
      method: "POST",
      body: {
        complete: task.status !== "complete",
        expectedRevision: task.revision,
      },
      key: crypto.randomUUID(),
    });
  };
  const openCurrent = async (
    id: string,
    type: "edit" | "detail" = "detail",
  ) => {
    const fetchTask = () =>
      client.fetchQuery({
        ...ownedQueryOptions<Task>(
          account.user.id,
          "task",
          `/tasks/${id}`,
          read,
        ),
        staleTime: 0,
      });
    const request = fetchTask();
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
          attempt = fetchTask();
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
            (k) =>
              k.startsWith(`focus:draft:${account.user.id}:`) &&
              !k.endsWith(":new"),
          );
  const allGroups = groups.data?.items || [];
  return (
    <WorkspaceLayout sidebarCollapsed={sidebarCollapsed}>
      <WorkspaceSidebar
        page={page}
        sidebarCollapsed={sidebarCollapsed}
        toggleSidebar={toggleSidebar}
        allGroups={allGroups}
        onNew={() => openPanel({ type: "new" })}
        onPage={setPage}
        onGroup={(id) => setPage("tasks", id)}
        email={account.user.email}
        connected={connected}
        focusHidden={focusHidden}
        onToggleFocus={() => setFocusHidden((hidden) => !hidden)}
        onSignOut={async () => {
          if (
            (settingsDirty || editorState.dirty || restoredDrafts.length > 0) &&
            !(await confirm("Sign out and discard your saved drafts?", {
              title: "Sign out?",
              confirmLabel: "Sign out",
              destructive: true,
            }))
          )
            return;
          await logout().catch((e) => setMessage(errorMessage(e)));
        }}
      />
      <WorkspaceMain page={page}>
        {recovery && (
          <RecoveryToast
            owner={account.user.id}
            key={`${recovery.kind}:${recovery.id}:${recovery.revision}`}
            item={recovery}
            execute={execute}
            connected={connected}
            onRestored={() => {
              setRecovery(null);
              setSaveNotice("Restored. Analytics updated.");
            }}
            onDismiss={() => setRecovery(null)}
          />
        )}
        {scheduling.busy && (
          <ToastNotice duration={0}>
            <LoadingIndicator text="Saving calendar change…" />
          </ToastNotice>
        )}
        {scheduling.error && (
          <ToastNotice
            tone="error"
            resetKey={scheduling.error}
            dismissible={!scheduling.needsRecovery}
          >
            {scheduling.error}
            {scheduling.pending ? (
              <Button
                disabled={!connected || scheduling.busy}
                onClick={scheduling.retry}
              >
                Retry calendar change
              </Button>
            ) : (
              <Button onClick={scheduling.dismiss}>
                {scheduling.discardLabel}
              </Button>
            )}
          </ToastNotice>
        )}
        {scheduling.toast && (
          <UndoToast
            {...scheduling.toast}
            onUndo={scheduling.undo}
            onExpire={scheduling.expire}
            disabled={!connected || scheduling.blocked}
          />
        )}

        <WorkspaceHeading
          page={page}
          date={date}
          zone={account.settings.timezone}
        />
        {!connected && (
          <ToastNotice tone="warning" duration={0}>
            You’re disconnected. Saved data may be out of date; changes are
            disabled.
            <Button onClick={refresh}>Reconnect</Button>
          </ToastNotice>
        )}
        {scheduling.choice && (
          <ScheduleScopeDialog
            busy={scheduling.choosing}
            error={scheduling.error}
            allAvailable={
              !!scheduling.choice.task.scheduledDate &&
              !!scheduling.choice.value.scheduledDate
            }
            onCancel={scheduling.cancelChoice}
            onChoose={scheduling.chooseScope}
          />
        )}
        {(focus.command.error ||
          focus.command.conflict ||
          focus.command.uncertain ||
          focus.command.retrying) && (
          <ToastNotice
            tone={focus.command.error ? "error" : "warning"}
            duration={0}
            dismissible={focus.command.record?.status === "rejected"}
            resetKey={focus.command.record?.command.key}
          >
            {focus.command.error ||
              "Resolve the saved timer action to continue."}{" "}
            <TimerRecoveryActions focus={focus} />
          </ToastNotice>
        )}
        {showFocus && (
          <TimerPanel
            focus={focus}
            task={focusTask}
            settings={account.settings}
            onClose={() => setShowFocus(false)}
            onFree={() => setFocusTask(null)}
          />
        )}
        {saveNotice && (
          <ToastNotice
            tone="success"
            resetKey={saveNotice}
            onDismiss={() => setSaveNotice("")}
          >
            {saveNotice}
          </ToastNotice>
        )}
        <WorkspaceCommandNotice
          message={message}
          mutation={completion}
          connected={connected}
          onRetry={() => {
            if (!unconfirmed) return;
            return submitCompletion({ ...completion.variables, retry: true });
          }}
          onDismiss={() => {
            setMessage("");
            if (completion.isError && !unconfirmed) completion.reset();
          }}
        />
        {restoredDrafts.length > 0 && !panel && (
          <ToastNotice duration={0}>
            You have a saved task draft.
            <Button
              onClick={() => {
                const id = restoredDrafts[0]?.split(":").pop();
                if (!id) return;
                return openCurrent(id, "edit");
              }}
            >
              Resume draft
            </Button>
            <Button
              onClick={async () => {
                pendingTaskRead.current = null;
                if (
                  await confirm("Discard saved task drafts?", {
                    title: "Discard drafts?",
                    confirmLabel: "Discard drafts",
                    destructive: true,
                  })
                ) {
                  restoredDrafts.forEach((k) => sessionStore.removeItem(k));
                  setSaveNotice("Drafts discarded.");
                }
              }}
            >
              Discard
            </Button>
          </ToastNotice>
        )}
        {(page === "calendar" || page === "tasks") && (
          <DailyProgress
            compact={page === "calendar"}
            day={todayReport.data}
            error={todayReport.error}
            onOpen={(date) => openPanel({ type: "day", date })}
          />
        )}
        {page === "tasks" && (
          <TaskFilters
            search={search}
            setSearch={setSearch}
            group={group}
            setGroup={setGroup}
            priority={priority}
            setPriority={setPriority}
            status={status}
            setStatus={setStatus}
            allGroups={allGroups}
          />
        )}
        {page === "calendar" && (
          <CalendarWorkspace
            owner={account.user.id}
            zone={account.settings.timezone}
            calendar={calendar}
            unscheduled={unscheduled}
            dragTask={calendarDragTask}
            unscheduledOpen={unscheduledOpen}
            setUnscheduledOpen={setUnscheduledOpen}
            allGroups={allGroups}
            taskActionsDisabled={
              !connected || completing || unconfirmed || scheduling.blocked
            }
            complete={complete}
            onTask={(task) => {
              setUnscheduledOpen(false);
              openPanel({ type: "detail", task });
            }}
            onCreate={() => {
              setUnscheduledOpen(false);
              openPanel({ type: "new" });
            }}
            onViewAll={() => {
              setUnscheduledOpen(false);
              clearTaskFilters();
              setView("unscheduled");
              setPage("tasks");
            }}
          >
            <Calendar
              loading={calendar.isFetching && !calendar.error}
              focus={{
                active: focus.active,
                receivedAt: focus.receivedAt,
                blocked: focus.blocked,
                start: focus.start,
                change: focus.change,
              }}
              defaultFocusMinutes={account.settings.focusMinutes}
              onOpenFocus={() => setShowFocus(true)}
              draftDisabled={editorState.blocked}
              onDay={(date) => openPanel({ type: "day", date })}
              draftPreview={
                (panel?.type === "new" && !draftPreview?.taskId) ||
                (panel?.type === "edit" &&
                  panel.task.id === draftPreview?.taskId)
                  ? draftPreview
                  : null
              }
              days={calendarDays}
              tasks={calendar.data?.tasks}
              groups={allGroups}
              today={date}
              timezone={account.settings.timezone}
              onRange={setRangeStable}
              onTask={(task, historical) =>
                openPanel({ type: "detail", task, historical })
              }
              onCreate={(seed) => {
                if (panel?.type === "new" || panel?.type === "edit") {
                  if (editorState.blocked) {
                    setMessage(
                      "Confirm the pending save before changing its schedule.",
                    );
                    return;
                  }
                  setPanel({ ...panel, seed });
                } else openPanel({ type: "new", seed });
              }}
              disabled={
                !connected ||
                !!calendar.error ||
                calendar.isPending ||
                scheduling.blocked
              }
              onDragTaskChange={setCalendarDragTask}
              onSchedule={(task, value, before) =>
                scheduling.schedule(
                  task,
                  value,
                  before === undefined
                    ? undefined
                    : (key) =>
                        prepareBacklogPlacement(
                          account.user.id,
                          key,
                          unscheduled.data?.items ?? [],
                          task,
                          before,
                        ),
                )
              }
              onScheduleError={scheduling.reportError}
            />
          </CalendarWorkspace>
        )}
        {page === "tasks" && (
          <TaskListPanel
            owner={account.user.id}
            autoHideRecurring={
              autoHide.isPending
                ? autoHide.variables
                : !!account.settings.autoHideRecurring
            }
            savingAutoHide={autoHide.isPending}
            onAutoHideChange={autoHide.mutate}
            filteredEmpty={hasTaskFilters && anyTask.data?.items.length !== 0}
            checkingEmpty={checkForTasks && anyTask.isPending}
            setListVisibility={async (task, hide) => {
              try {
                await execute(
                  `/tasks/${task.id}/${hide && task.canHideOverdue ? "overdue" : "visibility"}/${hide ? "hide" : "show"}`,
                  {
                    method: "POST",
                    body: {},
                    key: crypto.randomUUID(),
                    owner: account.user.id,
                  },
                );
              } catch (error) {
                setMessage(errorMessage(error));
              }
            }}
            onClearFilters={clearTaskFilters}
            status={status}
            tasks={tasks}
            zone={account.settings.timezone}
            allGroups={allGroups}
            disabled={
              !connected || completing || unconfirmed || scheduling.blocked
            }
            complete={complete}
            onOpen={(task) => openPanel({ type: "detail", task })}
            onCreate={() => openPanel({ type: "new" })}
            view={view}
            setView={setView}
            cursor={cursor}
            setCursor={setCursor}
          />
        )}
        {page === "progress" && (
          <ProgressPanel
            report={report}
            reportFrom={reportFrom}
            reportTo={reportTo}
            period={period}
            setPeriod={setPeriod}
            periodDate={periodDate}
            setPeriodDate={setPeriodDate}
            selectedReportDate={selectedReportDate}
            date={date}
            onDay={(date) => openPanel({ type: "day", date })}
          />
        )}
        {page === "groups" && (
          <Groups
            owner={account.user.id}
            groups={groups.data?.items}
            loading={
              groups.data === undefined
                ? groups.isPending &&
                  connected &&
                  groups.fetchStatus !== "paused"
                : groups.fetchStatus !== "idle"
            }
            error={groups.error}
            onRefresh={() => groups.refetch({ cancelRefetch: false })}
            execute={execute}
            disabled={!connected}
          />
        )}
        {page === "settings" && (
          <>
            <SettingsForm
              onDirtyChange={setSettingsDirty}
              key={account.user.id}
              owner={account.user.id}
              settings={account.settings}
              read={read}
              execute={execute}
              publishSettings={publishSettings}
              disabled={!connected}
            />
          </>
        )}
        <FloatingFocus
          hidden={focusHidden}
          focus={focus}
          onOpen={() => setShowFocus(true)}
        />
      </WorkspaceMain>
      {panel?.type === "new" || panel?.type === "edit" ? (
        <TaskEditor
          defaultFocusMinutes={account.settings.focusMinutes}
          key={panel.type === "edit" ? panel.task.id : "new"}
          onStateChange={setEditorState}
          onDraftChange={page === "calendar" ? onDraftChange : undefined}
          owner={account.user.id}
          zone={account.settings.timezone}
          groups={allGroups}
          task={panel.type === "edit" ? panel.task : undefined}
          seed={panel.seed}
          disabled={!connected}
          execute={execute}
          onClose={() => {
            setDraftPreview(null);
            setPanel(null);
          }}
          onSaved={(created) => {
            setDraftPreview(null);
            setEditorState({ dirty: false, blocked: false });
            setPanel(null);
            if (!created) return;
            if (page === "calendar" && !created.scheduledDate)
              setUnscheduledOpen(true);
            setSaveNotice(
              created.scheduledDate
                ? "Task created."
                : "Task created in Unscheduled. Add a scheduled date to place it on the calendar.",
            );
          }}
        />
      ) : panel?.type === "detail" ? (
        <TaskDetail
          owner={account.user.id}
          defaultFocusMinutes={account.settings.focusMinutes}
          key={panel.task.id + String(panel.historical)}
          task={panel.task}
          historical={!!panel.historical}
          zone={account.settings.timezone}
          groups={allGroups}
          execute={execute}
          disabled={
            !connected || completing || unconfirmed || scheduling.blocked
          }
          onClose={() => setPanel(null)}
          onEdit={() => openCurrent(panel.task.id, "edit")}
          onCurrent={() => openCurrent(panel.task.id)}
          onComplete={complete}
          onFocus={() => {
            setFocusTask(panel.task);
            setShowFocus(true);
          }}
          onDeleted={(task) => {
            setPanel(null);
            setRecovery({
              kind: "task",
              id: task.id,
              revision: task.revision + 1,
            });
          }}
          onStopped={(id, revision) => {
            setPanel(null);
            setRecovery({ kind: "series", id, revision });
          }}
        />
      ) : panel?.type === "day" ? (
        <DayDetailPanel
          day={day}
          selectedDate={panel.date}
          date={date}
          onClose={() => setPanel(null)}
          onTask={(task, historical) =>
            openPanel({ type: "detail", task, historical })
          }
        />
      ) : null}
    </WorkspaceLayout>
  );
}
