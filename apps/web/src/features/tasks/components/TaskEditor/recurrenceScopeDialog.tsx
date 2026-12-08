import { Alert } from "../../../../shared/components/Alert";
import { Button } from "../../../../shared/components/Button";
import { Dialog } from "../../../../shared/components/Dialog";
import { Repeat2 } from "lucide-react";
import type { Task } from "../../../../shared/api/domainTypes";
import type { Draft } from "../../types/taskTypes";
export function RecurrenceScopeDialog({
  task,
  draft,
  seriesRevision,
  seriesError,
  onDismiss,
  onSave,
}: {
  task?: Task | undefined;
  draft: Draft;
  seriesRevision: number | null;
  seriesError: string;
  onDismiss: () => void;
  onSave: (scope: "one" | "following") => void | Promise<void>;
}) {
  return (
    <Dialog
      title="Edit repeating task"
      icon={Repeat2}
      onDismiss={() => onDismiss()}
      description={`Change this task and future repetitions starting ${task?.originalOccurrenceDate || task?.scheduledDate}. Earlier repetitions stay unchanged. Completed or focused tasks retain their accepted values. Recurrence rule changes require This and following.`}
      actions={
        <>
          <Button
            type="button"
            disabled={!!draft.cadence}
            onClick={() => onSave("one")}
          >
            This occurrence
          </Button>
          <Button
            type="button"
            color="primary"
            variant="solid"
            disabled={
              seriesRevision === null ||
              task?.status === "complete" ||
              !!task?.actualFocusSeconds
            }
            onClick={() => onSave("following")}
          >
            This and following
          </Button>
        </>
      }
    >
      {seriesError && (
        <Alert tone="error" role="alert">
          {seriesError}
        </Alert>
      )}
    </Dialog>
  );
}
