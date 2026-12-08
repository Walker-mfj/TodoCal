"use client";
import { Alert } from "../../../shared/components/Alert";
import { Select } from "../../../shared/components/Select";
import { Button } from "../../../shared/components/Button";
import { LoadingRegion } from "../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonRow,
  SkeletonStack,
} from "../../../shared/components/Skeleton";
import { bindStyles } from "../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);
import { ListTodo } from "lucide-react";
import { TaskRow } from "../../../features/tasks";
import { errorMessage } from "../../../shared/api/apiClient";
import type { Task, Group } from "../../../shared/api/domainTypes";
export function TaskListPanel({
  tasks,
  zone,
  allGroups,
  disabled,
  complete,
  onOpen,
  onCreate,
  view,
  setView,
  cursor,
  setCursor,
}: {
  tasks: {
    data?: { items: Task[]; nextCursor: string | null } | undefined;
    isPending: boolean;
    error: unknown;
  };
  zone: string;
  allGroups: Group[];
  disabled: boolean;
  complete: (task: Task) => void | Promise<unknown>;
  onOpen: (task: Task) => void;
  onCreate: () => void;
  view: string;
  setView: (value: string) => void;
  cursor: string;
  setCursor: (value: string) => void;
}) {
  return (
    <section className={cx("task-list-card")}>
      <div className={cx("list-heading")}>
        <h2>Your tasks</h2>
        <Select
          aria-label="Task view"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          {[
            ["all", "All tasks"],
            ["today", "Today"],
            ["upcoming", "Upcoming"],
            ["overdue", "Overdue"],
            ["unscheduled", "Unscheduled"],
            ["previously-unfinished", "Previously unfinished"],
          ].map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      {tasks.isPending ? (
        <div>
          <LoadingRegion label="Loading tasks…" layout="block">
            <SkeletonStack gap="md">
              {[0, 1, 2].map((row) => (
                <SkeletonRow key={row}>
                  <Skeleton width={18} height={18} />
                  <SkeletonStack>
                    <Skeleton width="75%" height={14} />
                    <Skeleton width="50%" height={12} />
                  </SkeletonStack>
                  <Skeleton width={40} height={16} />
                </SkeletonRow>
              ))}
            </SkeletonStack>
          </LoadingRegion>
        </div>
      ) : tasks.error ? (
        <Alert tone="error">{errorMessage(tasks.error)}</Alert>
      ) : tasks.data?.items.length ? (
        tasks.data.items.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            zone={zone}
            groups={allGroups}
            disabled={disabled}
            onComplete={complete}
            onOpen={() => onOpen(t)}
          />
        ))
      ) : (
        <div className={cx("empty-state")}>
          <ListTodo size={30} />
          <h3>A little space to begin.</h3>
          <p>No tasks match this view.</p>
          <Button onClick={() => onCreate()}>Add your first task</Button>
        </div>
      )}
      <div className={cx("pagination")}>
        {cursor && <Button onClick={() => setCursor("")}>First page</Button>}
        {tasks.data?.nextCursor && (
          <Button onClick={() => setCursor(tasks.data!.nextCursor!)}>
            Next 100 tasks
          </Button>
        )}
      </div>
    </section>
  );
}
