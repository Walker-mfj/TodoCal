"use client";
import {
  CardHeading,
  ContentCard,
} from "../../../shared/components/ContentCard";
import { Alert } from "../../../shared/components/Alert";
import { Switch } from "../../../shared/components/Switch";
import { FormField } from "../../../shared/components/FormField";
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
import { OrderedTasks } from "../OrderedTasks";
import { errorMessage } from "../../../shared/api/apiClient";
import type { Task, Group } from "../../../shared/api/domainTypes";
export function TaskListPanel({
  owner,
  tasks,
  autoHideRecurring,
  savingAutoHide,
  onAutoHideChange,
  filteredEmpty,
  checkingEmpty,
  onClearFilters,
  status,
  zone,
  allGroups,
  disabled,
  complete,
  setListVisibility,
  onOpen,
  onCreate,
  view,
  setView,
  cursor,
  setCursor,
}: {
  owner: string;
  autoHideRecurring: boolean;
  savingAutoHide: boolean;
  onAutoHideChange: (checked: boolean) => void;
  filteredEmpty: boolean;
  checkingEmpty: boolean;
  onClearFilters: () => void;
  status: string;
  tasks: {
    data?: { items: Task[]; nextCursor: string | null } | undefined;
    isPending: boolean;
    error: unknown;
  };
  zone: string;
  allGroups: Group[];
  disabled: boolean;
  setListVisibility: (task: Task, hide: boolean) => Promise<void>;
  complete: (task: Task) => void | Promise<unknown>;
  onOpen: (task: Task) => void;
  onCreate: () => void;
  view: string;
  setView: (value: string) => void;
  cursor: string;
  setCursor: (value: string) => void;
}) {
  return (
    <ContentCard layout="panel" className={cx("task-list-card")}>
      <CardHeading wrap>
        <h2>Your tasks</h2>
        <FormField
          layout="checkbox"
          className={cx("auto-hide")}
          label="Auto-hide past recurring tasks"
          title="Hide unfinished recurring tasks after their day and scheduled end. Find them in Hidden tasks or on the calendar."
        >
          <Switch
            checked={autoHideRecurring}
            onCheckedChange={onAutoHideChange}
            disabled={disabled || savingAutoHide}
          />
        </FormField>
        <Select
          aria-label="Task view"
          value={view}
          onChange={(e) => setView(e.target.value)}
          options={[
            { value: "all", label: "All tasks" },
            { value: "today", label: "Today" },
            { value: "upcoming", label: "Upcoming" },
            { value: "overdue", label: "Overdue" },
            { value: "hidden", label: "Hidden tasks" },
            { value: "unscheduled", label: "Unscheduled" },
            { value: "previously-unfinished", label: "Previously unfinished" },
          ]}
        />
      </CardHeading>
      {tasks.isPending || checkingEmpty ? (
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
        <OrderedTasks
          key={owner}
          owner={owner}
          items={tasks.data.items}
          zone={zone}
          groups={allGroups}
          disabled={disabled}
          hiddenView={view === "hidden"}
          setListVisibility={setListVisibility}
          complete={complete}
          onOpen={onOpen}
        />
      ) : (
        <div className={cx("empty-state")}>
          <ListTodo size={30} />
          {view === "hidden" ? (
            <h3>No hidden tasks match this view.</h3>
          ) : filteredEmpty ? (
            <>
              <h3>No tasks match this view.</h3>
              <p>
                {status === "complete" &&
                (view === "previously-unfinished" || view === "overdue")
                  ? "This view only includes unfinished tasks. Choose Active or clear your filters."
                  : "Try a different search or clear your filters to see all tasks."}
              </p>
              <Button onClick={onClearFilters}>Clear filters</Button>
            </>
          ) : cursor ? (
            <h3>No more tasks on this page.</h3>
          ) : (
            <>
              <h3>No tasks yet</h3>
              <Button onClick={onCreate}>Add your first task</Button>
            </>
          )}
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
    </ContentCard>
  );
}
