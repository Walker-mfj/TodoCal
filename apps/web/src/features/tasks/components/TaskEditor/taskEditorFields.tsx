import { Timer } from "lucide-react";
import { Skeleton } from "../../../../shared/components/Skeleton";
import { FormField } from "../../../../shared/components/FormField";
import { Input } from "../../../../shared/components/Input";
import { Checkbox } from "../../../../shared/components/Checkbox";
import { Select } from "../../../../shared/components/Select";
import { TextArea } from "../../../../shared/components/TextArea";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./taskEditorFields.module.css";
import { priorityLabels } from "../../../../shared/constants/priorityLabels";
import { recurrenceSummary } from "../../utils/recurrenceSummary";
import type { Draft } from "../../types/taskTypes";
import type {
  Group,
  Task,
  RecurrenceRule,
} from "../../../../shared/api/domainTypes";
const cx = bindStyles(styles);
type Fields = {
  draft: Draft;
  change: (key: keyof Draft, value: string | number) => void;
};
export function TaskContentFields({
  draft,
  change,
  groups,
}: Fields & { groups: Group[] }) {
  return (
    <>
      {" "}
      <FormField label="Task title">
        <Input
          autoFocus
          required
          maxLength={300}
          name="title"
          value={draft.title}
          onChange={(e) => change("title", e.target.value)}
          placeholder="What would you like to do?"
        />
      </FormField>
      <FormField label="Description">
        <TextArea
          rows={3}
          maxLength={10000}
          name="description"
          value={draft.description || ""}
          onChange={(e) => change("description", e.target.value)}
          placeholder="A few helpful details…"
        />
      </FormField>
      <div className={cx("form-row")}>
        <FormField label="Group">
          <Select
            name="groupId"
            value={draft.groupId || ""}
            onChange={(e) => change("groupId", e.target.value)}
          >
            <option value="">No group</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Priority">
          <Select
            name="priority"
            value={draft.priority || "medium"}
            onChange={(e) => change("priority", e.target.value)}
          >
            {(["low", "medium", "high"] as const).map((p) => (
              <option key={p} value={p}>
                {priorityLabels[p]}
              </option>
            ))}
          </Select>
        </FormField>
      </div>
    </>
  );
}
export function TaskScheduleFields({
  draft,
  change,
  zone,
}: Fields & { zone: string }) {
  return (
    <>
      {" "}
      <FormField label="Scheduled date">
        <Input
          type="date"
          name="scheduledDate"
          value={draft.scheduledDate || ""}
          onChange={(e) => change("scheduledDate", e.target.value)}
        />
      </FormField>
      <div className={cx("form-row")}>
        <FormField label="Start time">
          <Input
            type="time"
            name="startTime"
            value={draft.startTime || ""}
            onChange={(e) => change("startTime", e.target.value)}
          />
        </FormField>
        <FormField label="End time">
          <Input
            type="time"
            name="endTime"
            value={draft.endTime || ""}
            onChange={(e) => change("endTime", e.target.value)}
          />
        </FormField>
      </div>
      {!!(draft.startTime || draft.endTime) && (
        <FormField label="Scheduled end date">
          <Input
            type="date"
            name="scheduledEndDate"
            value={draft.scheduledEndDate || draft.scheduledDate || ""}
            onChange={(e) => change("scheduledEndDate", e.target.value)}
          />
        </FormField>
      )}
      <small>Leave times empty for an untimed task. Times use {zone}.</small>
      <FormField label="Deadline (optional)">
        <Input
          type="datetime-local"
          name="deadline"
          value={draft.deadline || ""}
          onChange={(e) => change("deadline", e.target.value)}
        />
      </FormField>
    </>
  );
}
export function TaskRecurrenceFields({
  draft,
  change,
  task,
  seriesRule,
  readOnly = false,
}: Fields & {
  task?: Task | undefined;
  seriesRule: RecurrenceRule | null;
  readOnly?: boolean;
}) {
  if (task?.seriesId && readOnly)
    return (
      <>
        <FormField label="Repeat">
          {seriesRule ? (
            <Input
              readOnly
              value={recurrenceSummary(
                seriesRule.cadence,
                seriesRule.intervalDays,
                seriesRule.endDate ?? undefined,
              )}
            />
          ) : (
            <Skeleton height={40} />
          )}
        </FormField>
        {seriesRule?.timezone && (
          <small>Repeats in {seriesRule.timezone}.</small>
        )}
      </>
    );
  return (
    <>
      {" "}
      {(!task || task.seriesId) && (
        <>
          <FormField label="Repeat">
            <Select
              name="cadence"
              value={draft.cadence || seriesRule?.cadence || "none"}
              onChange={(e) => change("cadence", e.target.value)}
            >
              {!task && <option value="none">Does not repeat</option>}
              <option value="daily">Daily</option>
              <option value="interval">Every N days</option>
              <option value="weekly">Weekly</option>
            </Select>
          </FormField>
          {(draft.cadence || seriesRule?.cadence) &&
            draft.cadence !== "none" && (
              <>
                {(draft.cadence || seriesRule?.cadence) === "interval" && (
                  <FormField label="Every (days)">
                    <Input
                      type="number"
                      min={2}
                      max={365}
                      name="intervalDays"
                      value={
                        draft.intervalDays || seriesRule?.intervalDays || 2
                      }
                      onChange={(e) => {
                        change("intervalDays", Number(e.target.value));
                        if (task && !draft.cadence && seriesRule)
                          change("cadence", seriesRule.cadence);
                      }}
                    />
                  </FormField>
                )}
                <FormField label="Repeat until (inclusive)">
                  <Input
                    type="date"
                    min={task ? undefined : draft.scheduledDate}
                    name="endDate"
                    value={draft.endDate ?? seriesRule?.endDate ?? ""}
                    onChange={(e) => {
                      change("endDate", e.target.value);
                      if (task && !draft.cadence && seriesRule)
                        change("cadence", seriesRule.cadence);
                    }}
                  />
                </FormField>
                {seriesRule?.timezone && (
                  <small>Repeats in {seriesRule.timezone}.</small>
                )}
                <p className={cx("recurrence-summary")}>
                  {recurrenceSummary(
                    draft.cadence || seriesRule?.cadence || "none",
                    draft.intervalDays || seriesRule?.intervalDays || 2,
                    draft.endDate ?? seriesRule?.endDate ?? undefined,
                  )}
                </p>
              </>
            )}
        </>
      )}
    </>
  );
}
export function TaskFocusFields({
  draft,
  change,
  planFocus,
  onPlanFocusChange,
  defaultFocusMinutes,
}: Fields & {
  planFocus: boolean;
  onPlanFocusChange: (checked: boolean) => void;
  defaultFocusMinutes: number;
}) {
  return (
    <div className={cx("focus-plan")}>
      <FormField
        label="Plan focus"
        layout="checkbox"
        className={cx("checkbox-label")}
      >
        <Checkbox
          checked={planFocus}
          onChange={(e) => {
            onPlanFocusChange(e.target.checked);
          }}
        />
      </FormField>
      {planFocus && (
        <>
          <div className={cx("form-row")}>
            <FormField label="Planned Pomodoros">
              <Input
                type="number"
                required
                min={1}
                max={2147483647}
                name="estimatedPomodoros"
                value={draft.estimatedPomodoros}
                onChange={(e) => change("estimatedPomodoros", e.target.value)}
              />
            </FormField>
            <FormField label="Session length (minutes)">
              <Input
                type="number"
                required
                min={1}
                max={180}
                name="focusMinutes"
                value={draft.focusMinutes ?? String(defaultFocusMinutes)}
                onChange={(e) => change("focusMinutes", e.target.value)}
              />
            </FormField>
          </div>
          <div className={cx("focus-details")}>
            <div className={cx("focus-summary")}>
              <Timer size={15} aria-hidden="true" />
              <span>Total focus time</span>
              <output aria-label="Total focus time">
                {Number(draft.estimatedPomodoros) *
                  Number(draft.focusMinutes ?? defaultFocusMinutes)}{" "}
                min
              </output>
            </div>
            <small className={cx("focus-note")}>
              Focus time is separate from your calendar schedule. Completing
              focus does not complete the task.
            </small>
          </div>
        </>
      )}
    </div>
  );
}
