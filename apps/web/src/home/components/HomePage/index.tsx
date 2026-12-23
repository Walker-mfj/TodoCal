"use client";
import { useCallback, useState } from "react";
import { DateTime } from "luxon";
import { useDayReport, usePeriodReport } from "../../../features/analytics";
import { AuthScreen, useSession } from "../../../features/auth";
import {
  Calendar,
  DailyProgress,
  ScheduleScopeDialog,
  UndoToast,
  useCalendarRange,
  useSchedule,
} from "../../../features/calendar";
import {
  FloatingFocus,
  TimerPanel,
  TimerRecoveryActions,
  useFocus,
} from "../../../features/focus";
import { SettingsForm, useAutoHideSettings } from "../../../features/settings";
import {
  Groups,
  RecoveryToast,
  TaskDetail,
  TaskEditor,
  useTaskCompletion,
  useTaskGroups,
  useTaskList,
  type RecoveryItem,
} from "../../../features/tasks";
import { errorMessage } from "../../../shared/api/apiClient";
import type { Task } from "../../../shared/api/domainTypes";
import { Button } from "../../../shared/components/Button";
import { LoadingIndicator } from "../../../shared/components/LoadingIndicator";
import { ToastProvider, ToastNotice } from "../../../shared/components/Toast";
import { useToday } from "../../../shared/hooks/useToday";
import { useDayRollover } from "../../hooks/useDayRollover";
import { useWorkspacePanels } from "../../hooks/useWorkspacePanels";
import { WorkspaceSidebar } from "../WorkspaceSidebar";
import { WorkspaceCommandNotice } from "./WorkspaceCommandNotice";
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
import { TimezoneGate } from "./TimezoneGate";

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
  const owner = account.user.id;
  const focus = useFocus();
  const {
    page,
    updatePage,
    showFocus,
    setShowFocus,
    sidebarCollapsed,
    toggleSidebar,
  } = useWorkspaceNavigation(owner);
  const [focusHidden, setFocusHidden] = useState(false);
  const [focusTask, setFocusTask] = useState<Task | null>(null);
  const date = useToday(account.settings.timezone);
  useDayRollover(owner, date);
  const [message, setMessage] = useState("");
  const {
    search,
    setSearch,
    setComposing,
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
  const [recovery, setRecovery] = useState<RecoveryItem | null>(null);
  const [saveNotice, setSaveNotice] = useState("");
  const [range, setRange] = useState(() => ({
    from: DateTime.fromISO(date).startOf("week").toISODate()!,
    to: DateTime.fromISO(date).startOf("week").plus({ weeks: 1 }).toISODate()!,
  }));
  const [period, setPeriod] = useState<"week" | "month">("week"),
    [periodDate, setPeriodDate] = useState(date);
  const periodStart = DateTime.fromISO(periodDate).startOf(period);
  const reportFrom = periodStart.toISODate()!,
    reportTo = periodStart
      .plus(period === "week" ? { weeks: 1 } : { months: 1 })
      .toISODate()!;

  const panels = useWorkspacePanels({
    owner,
    read,
    page,
    updatePage,
    setGroup,
    reportFrom,
    reportTo,
    setMessage,
    setSaveNotice,
  });
  const { panel, openPanel, closePanel, setPage } = panels;
  const report = usePeriodReport(period, periodDate, page === "progress");
  const { calendar, calendarDays, loadMonth } = useCalendarRange(
    range,
    page === "calendar",
  );
  const groups = useTaskGroups();
  const inRange = page === "calendar" && range.from <= date && date < range.to;
  const todaySummary = inRange
    ? calendar.data?.days.find((day) => day.date === date)
    : undefined;
  // Day details have additional analytics. Only the progress ring uses the range summary.
  const needsReport =
    page === "tasks" ||
    (page === "calendar" && !todaySummary && (!inRange || !calendar.isPending));
  const todayReport = useDayReport(needsReport ? date : null);
  const day = useDayReport(panel?.type === "day" ? panel.date : null);
  const { tasks, checkingEmpty, filteredEmpty } = useTaskList({
    params,
    enabled: page === "tasks",
    hasTaskFilters,
    autoHideRecurring: !!account.settings.autoHideRecurring,
  });
  const [calendarDragTask, setCalendarDragTask] = useState<Task | null>(null);
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const unscheduled = useBacklog(page === "calendar", unscheduledOpen);
  const autoHide = useAutoHideSettings({
    owner,
    settings: account.settings,
    execute,
    publishSettings,
    onError: setMessage,
  });
  const taskActions = useTaskCompletion({
    owner,
    connected,
    execute,
    onCompleted(task) {
      closePanel();
      if (page === "tasks" && task?.status === "complete")
        setRecovery({
          kind: "completion",
          id: task.id,
          revision: task.revision,
        });
    },
  });
  const scheduling = useSchedule((key) => confirmBacklogPlacement(owner, key));
  const setRangeStable = useCallback(
    (from: string, to: string) =>
      setRange((r) => (r.from === from && r.to === to ? r : { from, to })),
    [],
  );
  const taskActionsDisabled = taskActions.blocked || scheduling.blocked;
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
          if (!(await panels.confirmSignOut())) return;
          await logout().catch((e) => setMessage(errorMessage(e)));
        }}
      />
      <WorkspaceMain page={page}>
        {recovery && (
          <RecoveryToast
            owner={owner}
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
          notice={taskActions.notice}
          connected={connected}
          onDismiss={() => setMessage("")}
        />
        {panels.hasSavedDraft && !panel && (
          <ToastNotice duration={0}>
            You have a saved task draft.
            <Button onClick={panels.resumeDraft}>Resume draft</Button>
            <Button onClick={panels.discardDrafts}>Discard</Button>
          </ToastNotice>
        )}
        {(page === "calendar" || page === "tasks") && (
          <DailyProgress
            compact={page === "calendar"}
            day={todaySummary ?? todayReport.data}
            error={needsReport ? todayReport.error : null}
            onOpen={(date) => openPanel({ type: "day", date })}
          />
        )}
        {page === "tasks" && (
          <TaskFilters
            search={search}
            setSearch={setSearch}
            setComposing={setComposing}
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
            owner={owner}
            zone={account.settings.timezone}
            calendar={calendar}
            unscheduled={unscheduled}
            dragTask={calendarDragTask}
            unscheduledOpen={unscheduledOpen}
            setUnscheduledOpen={setUnscheduledOpen}
            allGroups={allGroups}
            taskActionsDisabled={taskActionsDisabled}
            complete={taskActions.complete}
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
              draftDisabled={panels.draftBlocked}
              onDay={(date) => openPanel({ type: "day", date })}
              draftPreview={panels.draftPreview}
              days={calendarDays}
              tasks={calendar.data?.tasks}
              groups={allGroups}
              today={date}
              timezone={account.settings.timezone}
              onRange={setRangeStable}
              onMonthMount={loadMonth}
              onTask={(task, historical) =>
                openPanel({ type: "detail", task, historical })
              }
              onCreate={panels.scheduleDraft}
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
                          owner,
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
            owner={owner}
            autoHideRecurring={autoHide.checked}
            savingAutoHide={autoHide.saving}
            onAutoHideChange={autoHide.save}
            filteredEmpty={filteredEmpty}
            checkingEmpty={checkingEmpty}
            setListVisibility={taskActions.setListVisibility}
            onClearFilters={clearTaskFilters}
            status={status}
            tasks={tasks}
            zone={account.settings.timezone}
            allGroups={allGroups}
            disabled={taskActionsDisabled}
            complete={taskActions.complete}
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
            selectedReportDate={panels.selectedReportDate}
            date={date}
            onDay={(date) => openPanel({ type: "day", date })}
          />
        )}
        {page === "groups" && (
          <Groups
            owner={owner}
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
          <SettingsForm
            onDirtyChange={panels.setSettingsDirty}
            key={owner}
            owner={owner}
            settings={account.settings}
            read={read}
            execute={execute}
            publishSettings={publishSettings}
            disabled={!connected}
          />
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
          onStateChange={panels.setEditorState}
          onDraftChange={page === "calendar" ? panels.onDraftChange : undefined}
          owner={owner}
          zone={account.settings.timezone}
          groups={allGroups}
          task={panel.type === "edit" ? panel.task : undefined}
          seed={panel.seed}
          disabled={!connected}
          execute={execute}
          onClose={closePanel}
          onSaved={(created) => {
            closePanel();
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
          owner={owner}
          defaultFocusMinutes={account.settings.focusMinutes}
          key={panel.task.id + String(panel.historical)}
          task={panel.task}
          historical={!!panel.historical}
          zone={account.settings.timezone}
          groups={allGroups}
          execute={execute}
          disabled={taskActionsDisabled}
          onClose={closePanel}
          onEdit={() => panels.openCurrent(panel.task.id, "edit")}
          onCurrent={() => panels.openCurrent(panel.task.id)}
          onComplete={taskActions.complete}
          onFocus={() => {
            setFocusTask(panel.task);
            setShowFocus(true);
          }}
          onDeleted={(task) => {
            closePanel();
            setRecovery({
              kind: "task",
              id: task.id,
              revision: task.revision + 1,
            });
          }}
          onStopped={(id, revision) => {
            closePanel();
            setRecovery({ kind: "series", id, revision });
          }}
        />
      ) : panel?.type === "day" ? (
        <DayDetailPanel
          day={day}
          selectedDate={panel.date}
          date={date}
          onClose={closePanel}
          onTask={(task, historical) =>
            openPanel({ type: "detail", task, historical })
          }
        />
      ) : null}
    </WorkspaceLayout>
  );
}
