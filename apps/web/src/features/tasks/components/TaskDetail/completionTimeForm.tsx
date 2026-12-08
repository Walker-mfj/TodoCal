"use client";
import { errorMessage } from "../../../../shared/api/apiClient";
import { Alert } from "../../../../shared/components/Alert";
import { FormField } from "../../../../shared/components/FormField";
import { Input } from "../../../../shared/components/Input";
import { Button } from "../../../../shared/components/Button";

import { useEffect, useState } from "react";
import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "../../../../shared/utils/timezone";
import type { Task } from "../../../../shared/api/domainTypes";
export function CompletionTimeForm({
  task,
  zone,
  locked,
  saving = false,
  onSave,
}: {
  task: Task;
  zone: string;
  locked: boolean;
  saving?: boolean;
  onSave: (completedAt: string) => void | Promise<void>;
}) {
  const [completionError, setCompletionError] = useState("");
  const [completedAt, setCompletedAt] = useState("");
  useEffect(() => {
    setCompletedAt(
      task.completedAt
        ? DateTime.fromISO(task.completedAt)
            .setZone(browserCompatibleTimezone(zone))
            .toFormat("yyyy-MM-dd'T'HH:mm")
        : "",
    );
  }, [task.completedAt, zone]);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const value = DateTime.fromISO(completedAt, {
          zone: browserCompatibleTimezone(zone),
        });
        if (
          !value.isValid ||
          value.toFormat("yyyy-MM-dd'T'HH:mm") !== completedAt
        ) {
          setCompletionError("Enter a valid completion time.");
          return;
        }
        setCompletionError("");
        Promise.resolve(onSave(value.toUTC().toISO()!)).catch((e) =>
          setCompletionError(errorMessage(e)),
        );
      }}
    >
      <FormField label="Change completed at">
        <Input
          type="datetime-local"
          required
          value={completedAt}
          disabled={locked}
          onChange={(event) => setCompletedAt(event.target.value)}
        />
      </FormField>
      <small>Time uses {zone}; the scheduled date stays unchanged.</small>
      <Button disabled={locked} loading={Boolean(saving)}>
        Save completion time
      </Button>
      {completionError && (
        <Alert tone="error" variant="plain" role="alert">
          {completionError}
        </Alert>
      )}
    </form>
  );
}
