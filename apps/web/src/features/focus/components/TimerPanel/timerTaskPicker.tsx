import { FormLabel } from "../../../../shared/components/FormField";
import { Select } from "../../../../shared/components/Select";
import { Button } from "../../../../shared/components/Button";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";
import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./timerTaskPicker.module.css";
import type { Task } from "../../../../shared/api/domainTypes";
import type { useFocusTasks } from "../../hooks/useFocusTasks";
const cx = bindStyles(styles);
export function TimerTaskPicker({
  task,
  choices,
  selectedTask,
  blocked,
  focusDate,
  onChoose,
}: {
  task: Task | null;
  choices: ReturnType<typeof useFocusTasks>;
  selectedTask?: Task | undefined;
  blocked: boolean;
  focusDate: string;
  onChoose: (id: string, task?: Task) => void;
}) {
  return (
    <FormLabel className={cx("focus-task-picker")}>
      Task
      <Select
        aria-label="Task"
        value={selectedTask?.id || ""}
        disabled={blocked || choices.isPending}
        onChange={(event) => {
          const next = choices.data?.find((t) => t.id === event.target.value);
          onChoose(event.target.value, next);
        }}
      >
        <option value="">Free focus · no task</option>
        {(task && !choices.data?.some((t) => t.id === task.id)
          ? [task, ...(choices.data || [])]
          : choices.data || []
        ).map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
            {t.estimatedPomodoros ? ` · ${t.estimatedPomodoros} Pomodoros` : ""}
          </option>
        ))}
      </Select>
      <small>
        Today’s tasks · {focusDate}. Open another day’s task from Calendar to
        focus on it.
      </small>
      {choices.isPending && (
        <small>
          <LoadingRegion label="Loading tasks…" layout="block">
            <SkeletonStack>
              <Skeleton width="70%" height={20} />
              <Skeleton width="95%" height={14} />
            </SkeletonStack>
          </LoadingRegion>
        </small>
      )}
      {choices.error && (
        <Button type="button" onClick={() => choices.refetch()}>
          Retry loading tasks
        </Button>
      )}
      {choices.data?.length === 0 && (
        <small>Focus is optional. Choose a task or start free focus.</small>
      )}
    </FormLabel>
  );
}
