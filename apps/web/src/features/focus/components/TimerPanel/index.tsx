"use client";
import { Alert } from "../../../../shared/components/Alert";
import { FormLabel } from "../../../../shared/components/FormField";
import { Input } from "../../../../shared/components/Input";
import { Button } from "../../../../shared/components/Button";

import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { taskFocusPlan } from "../../../../shared/utils/taskSchedule";
import { today } from "../../../../shared/utils/dateUtils";
import type { Task, Settings } from "../../../../shared/api/domainTypes";
import { useOwnedQuery } from "../../../auth";
import { kindLabel } from "../../utils/clock";
import type { FocusController, FocusKind } from "../../hooks/useFocus";
import { useRemaining } from "../../hooks/useRemaining";
import { useFocusTasks } from "../../hooks/useFocusTasks";
import { TimerTaskPicker } from "./timerTaskPicker";
import { TimerClock } from "./timerClock";
import { TimerRecoveryActions } from "../TimerRecoveryActions";

function pomodoroResult(
  seconds: number,
  recorded: number,
  planSeconds: number | null,
) {
  if (!planSeconds) return `${recorded} Pomodoro`;
  // Avoid rounding an unfinished Pomodoro up to the next whole one.
  const units = Math.floor((seconds * 100) / planSeconds) / 100;
  return `${units} ${units === 1 ? "Pomodoro" : "Pomodoros"}`;
}

export function TimerPanel({
  focus,
  task,
  settings,
  onClose,
  onFree,
}: {
  focus: FocusController;
  task: Task | null;
  settings: Settings;
  onClose: () => void;
  onFree: () => void;
}) {
  const actions = usePendingAction();
  const focusDate = today(settings.timezone);
  const choices = useFocusTasks(focusDate);
  const [selectedId, setSelectedId] = useState(task?.id || "");
  const selectedTask =
    choices.data?.find((t) => t.id === selectedId) ||
    (task?.id === selectedId ? task : undefined);
  const [kind, setKind] = useState<FocusKind>(focus.state?.nextKind || "focus");
  const [durations, setDurations] = useState({
    focus: String(task?.focusMinutes ?? settings.focusMinutes),
    short_break: String(settings.shortBreakMinutes),
    long_break: String(settings.longBreakMinutes),
  });
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    close.current?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Escape" && !event.repeat) {
        event.preventDefault();
        onClose();
      }
      if (
        event.key === "Tab" &&
        !close.current?.closest("section")?.contains(document.activeElement)
      ) {
        event.preventDefault();
        close.current?.focus();
      }
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onClose]);
  const last = focus.state?.last;
  const lastTask = last?.taskId
    ? (choices.data?.find((choice) => choice.id === last.taskId) ??
      (task?.id === last.taskId ? task : undefined))
    : undefined;
  const active = focus.active;
  // After a reload, the last timer may belong to a task outside today's list.
  const detail = useOwnedQuery<Task>(
    "task",
    `/tasks/${last?.taskId ?? ""}`,
    !active && !!last?.taskId && !lastTask && !choices.isPending,
  );
  const { scheduled, planSeconds } = taskFocusPlan(
    lastTask ?? detail.data,
    settings.focusMinutes,
  );
  const remaining = useRemaining(active, focus.receivedAt);
  const currentKind = active?.kind || kind;
  const minutes = Number(durations[currentKind]);
  const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 180;
  const seconds = active ? remaining : valid ? minutes * 60 : 0;
  const ratio = active ? seconds / active.targetSeconds : 1;
  return (
    <section
      className={cx("focus-scene")}
      role="dialog"
      aria-modal="true"
      aria-label="Focus timer"
      onKeyDown={(event) => {
        if (event.key === "Tab") {
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
            ),
          );
          const first = controls[0],
            last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <header className={cx("focus-scene-header")}>
        <strong>TodoCal</strong>
        <Button
          ref={close}
          onClick={onClose}
          aria-label="Close focus timer — Back to calendar"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Back to calendar
        </Button>
      </header>
      <div className={cx("focus-scene-body")}>
        <h2>
          {active
            ? active.taskTitle || kindLabel[active.kind]
            : selectedTask?.title || "One thing at a time."}
        </h2>
        {!active && kind === "focus" && (
          <TimerTaskPicker
            task={task}
            choices={choices}
            selectedTask={selectedTask}
            blocked={focus.blocked}
            focusDate={focusDate}
            onChoose={(id, next) => {
              setSelectedId(id);
              setDurations((old) => ({
                ...old,
                focus: String(next?.focusMinutes ?? settings.focusMinutes),
              }));
              if (!id) onFree();
            }}
          />
        )}
        <div
          className={cx("focus-modes")}
          role="group"
          aria-label="Session mode"
        >
          {(["focus", "short_break", "long_break"] as FocusKind[]).map(
            (mode) => (
              <Button
                key={mode}
                disabled={!!active || focus.blocked}
                aria-pressed={currentKind === mode}
                onClick={() => setKind(mode)}
              >
                {kindLabel[mode]}
              </Button>
            ),
          )}
        </div>
        <FormLabel className={cx("focus-duration")}>
          Duration{" "}
          <Input
            type="number"
            min={1}
            max={180}
            step={1}
            disabled={!!active || focus.blocked}
            value={active ? active.targetSeconds / 60 : durations[kind]}
            onChange={(event) =>
              setDurations({ ...durations, [kind]: event.target.value })
            }
            aria-invalid={!active && !valid}
          />{" "}
          min
        </FormLabel>
        {!active && !valid && (
          <Alert tone="error" variant="plain" role="alert">
            Enter a whole number from 1 to 180 minutes.
          </Alert>
        )}
        <div className={cx("clock-space")}>
          <TimerClock
            seconds={seconds}
            ratio={ratio}
            active={active}
            connected={focus.connected}
            settlementPending={focus.query.isFetching}
          />
        </div>
        <div className={cx("focus-actions")}>
          <Button
            className={cx("focus-start")}
            disabled={
              focus.blocked ||
              (!active && !valid) ||
              (!!active && seconds === 0)
            }
            onClick={() =>
              actions.run("primary", () =>
                active
                  ? focus.change(
                      active.status === "paused" ? "resume" : "pause",
                    )
                  : focus.start(kind, selectedTask?.id, minutes),
              )
            }
            loading={Boolean(actions.isPending("primary") && focus.connected)}
          >
            {active
              ? active.status === "paused"
                ? "Resume"
                : "Pause"
              : "Start session"}
          </Button>
          {active && (
            <Button
              disabled={focus.blocked}
              onClick={() => actions.run("end", () => focus.change("end"))}
              loading={Boolean(actions.isPending("end") && focus.connected)}
            >
              End session
            </Button>
          )}
        </div>
        {focus.command.error && (
          <Alert tone="error" variant="plain" role="alert">
            {focus.command.error}
          </Alert>
        )}
        <TimerRecoveryActions focus={focus} />
        {focus.query.error && (
          <Button
            onClick={() => actions.run("refresh", () => focus.query.refetch())}
            loading={Boolean(actions.isPending("refresh") && focus.connected)}
          >
            Refresh timer
          </Button>
        )}
        {!active && last && (
          <p role="status" className={cx("focus-session-result")}>
            {last.status === "completed"
              ? "Session complete."
              : "Session ended."}{" "}
            {last.kind === "focus"
              ? `${Math.floor(last.focusSeconds / 60)} min focused${scheduled ? ` · ${scheduled} min scheduled` : ""} · ${pomodoroResult(last.focusSeconds, last.pomodoros, planSeconds)}.`
              : "Break saved. Break time does not count as focus."}
          </p>
        )}
        {focus.permission === "granted" && (
          <p className={cx("focus-hint")}>
            Keep this tab open to get notified when the timer ends.
          </p>
        )}
        {focus.permission === "default" && (
          <Button
            className={cx("focus-free")}
            onClick={() => actions.run("permission", focus.enableNotifications)}
            loading={Boolean(actions.isPending("permission"))}
          >
            Enable completion notifications
          </Button>
        )}
        {focus.permission === "denied" && (
          <p role="status">
            Notifications are blocked. The timer still works normally.
          </p>
        )}
      </div>
    </section>
  );
}
