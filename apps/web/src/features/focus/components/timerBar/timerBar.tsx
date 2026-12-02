"use client";
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import { LoadingIndicator } from "../../../../shared/components/loadingIndicator/loadingIndicator";
import { Button } from "../../../../shared/components/button/button";

import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./timerBar.module.css";
const cx = bindStyles(styles);

import { Timer, Pause, Play } from "lucide-react";
import type { FocusController } from "../../hooks/useFocus";
import { useRemaining } from "../../hooks/useRemaining";
import { kindLabel, timerLabel } from "../../utils/clock";
export function TimerBar({
  focus,
  onOpen,
}: {
  focus: FocusController;
  onOpen: () => void;
}) {
  const actions = usePendingAction();
  const a = focus.active;
  const remaining = useRemaining(a, focus.receivedAt);
  if (!a) return null;
  return (
    <section className={cx("timer-bar")} aria-label="Active timer">
      <Timer size={18} />
      <Button className={cx("text-button timer-title", true)} onClick={onOpen}>
        {a.taskTitle || kindLabel[a.kind]}
      </Button>
      <span
        className={cx("timer-digits")}
        role="timer"
        aria-label="Time remaining"
      >
        {timerLabel(remaining)}
      </span>
      <span className={cx("timer-state")}>
        {a.status === "paused" ? (
          "Paused"
        ) : !focus.connected ? (
          "Offline · estimated"
        ) : remaining === 0 ? (
          <>
            {focus.query.isFetching && <LoadingIndicator />}
            Confirming completion…
          </>
        ) : (
          kindLabel[a.kind]
        )}
      </span>
      <Button
        disabled={focus.blocked || remaining === 0}
        onClick={() =>
          void actions.run("primary", () =>
            focus.change(a.status === "paused" ? "resume" : "pause"),
          )
        }
        loading={Boolean(actions.isPending("primary") && focus.connected)}
        icon={a.status === "paused" ? <Play size={14} /> : <Pause size={14} />}
        spinnerSize={14}
      >
        {a.status === "paused" ? "Resume" : "Pause"}
      </Button>
      <Button
        disabled={focus.blocked}
        onClick={() => void actions.run("end", () => focus.change("end"))}
        loading={Boolean(actions.isPending("end") && focus.connected)}
      >
        End session
      </Button>
    </section>
  );
}
