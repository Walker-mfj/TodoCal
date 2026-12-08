"use client";
import { Alert } from "../../../../shared/components/Alert";
import { FormField } from "../../../../shared/components/FormField";
import { Fieldset } from "../../../../shared/components/Fieldset";
import { Input } from "../../../../shared/components/Input";
import { Button } from "../../../../shared/components/Button";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";
import { Skeleton } from "../../../../shared/components/Skeleton";

import { usePendingAction } from "../../../../shared/hooks/usePendingAction";
import { useDurableMutation } from "../../../../shared/hooks/useDurableMutation";
import {
  submittedDraft,
  useGroupDraft,
  validGroupCommand,
  type GroupBody,
} from "./groupDraft";

import { groupPalette } from "../../../../shared/constants/colorValues";
import { ContentCard } from "../../../../shared/components/ContentCard";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Dialog } from "../../../../shared/components/Dialog";
import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { errorMessage, type Execute } from "../../../../shared/api/apiClient";
import type { Group } from "../../../../shared/api/domainTypes";
const palette = groupPalette;
export function Groups({
  owner,
  groups,
  loading = false,
  error,
  onRefresh,
  execute,
  disabled,
}: {
  owner: string;
  groups: Group[] | undefined;
  loading?: boolean;
  error?: unknown;
  onRefresh?: () => Promise<unknown>;
  execute: Execute;
  disabled: boolean;
}) {
  const [deleting, setDeleting] = useState<{
    owner: string;
    group: Group;
  } | null>(null);
  const actions = usePendingAction();
  const [custom, setCustom] = useState(false);
  const form = useGroupDraft(owner);
  const command = useDurableMutation<GroupBody, unknown>({
    owner,
    operation: "groups",
    execute,
    validate: validGroupCommand,
    admitted: form.admitted,
    publish: (_result, settled) => form.finish(settled),
  });
  const recovery = command.record?.command;
  const draft = form.stored ?? submittedDraft(recovery);
  const { editing, name, color } = draft;
  const locked =
    command.busy || command.uncertain || command.conflict || command.blocked;
  const listUnavailable = loading || error != null || groups === undefined;
  const rowActionsLocked = locked || listUnavailable;
  const deletionStillCurrent = groups?.some(
    (group) =>
      group.id === deleting?.group.id &&
      group.revision === deleting.group.revision,
  );
  const rejected = command.record?.status === "rejected";
  const edit = (next: typeof draft) => {
    form.edit(next);
    if (rejected) command.dismiss();
  };
  const clear = () => edit({ editing: null, name: "", color });
  const latest = groups?.find(
    (group) => recovery?.path === `/groups/${group.id}`,
  );
  const canReapply =
    command.conflict &&
    !listUnavailable &&
    recovery?.method === "PATCH" &&
    "expectedRevision" in recovery.body &&
    latest &&
    latest.revision > recovery.body.expectedRevision;
  const retry = command.uncertain || command.retrying;
  return (
    <ContentCard>
      <p className={cx("eyebrow")}>ROOM FOR EVERY PART OF LIFE</p>
      <h2>Groups</h2>
      <p className={cx("muted")}>
        Deleting a group keeps its tasks and their history.
      </p>
      <div className={cx("group-list")}>
        {error != null && (
          <Alert tone="error">
            {errorMessage(error)}{" "}
            {onRefresh && (
              <Button
                type="button"
                disabled={loading}
                loading={actions.isPending("refresh-groups")}
                onClick={() => void actions.run("refresh-groups", onRefresh)}
              >
                Refresh groups
              </Button>
            )}
          </Alert>
        )}
        {groups === undefined && loading && error == null ? (
          <LoadingRegion label="Loading groups…">
            {[0, 1, 2].map((row) => (
              <span className={cx("group-row")} key={row}>
                <span className={cx("group-name")}>
                  <Skeleton width={8} height={8} variant="circle" />
                  <Skeleton width="60%" height={16} />
                </span>
                <span className={cx("group-actions")}>
                  <Skeleton width={46} height={36} />
                  <Skeleton width={60} height={36} />
                </span>
              </span>
            ))}
          </LoadingRegion>
        ) : groups === undefined && error == null ? (
          <p className={cx("muted")}>Group list is unavailable.</p>
        ) : groups?.length === 0 ? (
          <p className={cx("muted")}>No groups yet.</p>
        ) : null}
        {groups?.map((g) => (
          <div className={cx("group-row")} key={g.id}>
            <div className={cx("group-name")}>
              <span className={cx("dot")} style={{ background: g.color }} />
              <strong>{g.name}</strong>
            </div>
            <div className={cx("group-actions")}>
              <Button
                disabled={rowActionsLocked}
                onClick={() => {
                  edit({ editing: g, name: g.name, color: g.color });
                  setCustom(!palette.some(([, hex]) => hex === g.color));
                }}
              >
                Edit
              </Button>
              <Button
                color="danger"
                disabled={disabled || rowActionsLocked}
                onClick={() => setDeleting({ owner, group: g })}
                loading={
                  command.busy &&
                  !retry &&
                  recovery?.method === "DELETE" &&
                  recovery.path === `/groups/${g.id}`
                }
              >
                Delete
              </Button>
            </div>
          </div>
        ))}
      </div>
      {deleting?.owner === owner && deletionStillCurrent && (
        <Dialog
          role="alertdialog"
          title="Delete group?"
          icon={Trash2}
          destructive
          description={`Delete group “${deleting.group.name}”? Tasks will be kept.`}
          onDismiss={() => setDeleting(null)}
          actions={
            <Button
              type="button"
              color="danger"
              variant="solid"
              disabled={disabled || rowActionsLocked}
              onClick={() => {
                setDeleting(null);
                void command.run(`/groups/${deleting.group.id}`, "DELETE", {
                  expectedRevision: deleting.group.revision,
                });
              }}
            >
              Delete group
            </Button>
          }
        />
      )}
      <h3>{editing ? "Edit group" : "New group"}</h3>
      <ValidatedForm
        onSubmit={(e) => {
          e.preventDefault();
          if (locked || disabled || rejected) return;
          const current = form.read();
          if (!current?.name || (current.editing && listUnavailable)) return;
          void command.run(
            current.editing ? `/groups/${current.editing.id}` : "/groups",
            current.editing ? "PATCH" : "POST",
            {
              name: current.name,
              color: current.color,
              ...(current.editing
                ? { expectedRevision: current.editing.revision }
                : {}),
            },
          );
        }}
      >
        <Fieldset disabled={disabled || locked}>
          <div className={cx("form-row")}>
            <FormField label="Group name">
              <Input
                required
                maxLength={100}
                value={name}
                onChange={(e) => edit({ ...draft, name: e.target.value })}
              />
            </FormField>
            <div className={cx("group-color-field")}>
              <span className={cx("color-label")}>Color</span>
              <div
                className={cx("color-palette")}
                role="group"
                aria-label="Group color"
              >
                {palette.map(([name, hex]) => (
                  <Button
                    key={hex}
                    type="button"
                    className={cx("color-swatch")}
                    aria-label={name}
                    title={name}
                    aria-pressed={color === hex}
                    style={
                      {
                        backgroundColor: hex,
                        "--swatch": hex,
                      } as React.CSSProperties
                    }
                    onClick={() => {
                      edit({ ...draft, color: hex });
                      setCustom(false);
                    }}
                  />
                ))}
                <Button
                  type="button"
                  aria-pressed={
                    custom || !palette.some(([, hex]) => hex === color)
                  }
                  onClick={() => setCustom(true)}
                >
                  Custom color
                </Button>
              </div>
              {(custom || !palette.some(([, hex]) => hex === color)) && (
                <FormField label="Custom color">
                  <Input
                    type="color"
                    value={color}
                    onChange={(e) => edit({ ...draft, color: e.target.value })}
                  />
                </FormField>
              )}
            </div>
          </div>
        </Fieldset>
        {command.error && (
          <Alert tone="error" role="alert">
            {command.error}
          </Alert>
        )}
        {retry ? (
          <Button
            type="button"
            color="primary"
            variant="solid"
            disabled={disabled || command.busy}
            loading={command.retrying}
            onClick={() => void command.retry()}
          >
            {recovery?.method === "DELETE"
              ? "Retry group deletion"
              : recovery?.method === "PATCH"
                ? "Retry group update"
                : "Retry request"}
          </Button>
        ) : (
          <Button
            color="primary"
            variant="solid"
            disabled={
              disabled || locked || rejected || (!!editing && listUnavailable)
            }
            loading={command.busy && recovery?.method !== "DELETE"}
          >
            {editing ? "Save group" : "Create group"}
          </Button>
        )}
        {(command.conflict || command.blocked || rejected) && (
          <Button
            type="button"
            onClick={() => {
              if (recovery && recovery.method !== "DELETE")
                form.finish(recovery);
              command.dismiss();
            }}
          >
            Discard request
          </Button>
        )}
        {canReapply && (
          <Button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (!("name" in recovery.body)) return;
              form.edit({
                editing: latest,
                name: recovery.body.name,
                color: recovery.body.color,
              });
              command.dismiss();
            }}
          >
            Reapply group changes
          </Button>
        )}
        {editing &&
          !command.uncertain &&
          !command.blocked &&
          !command.conflict && (
            <Button type="button" disabled={command.busy} onClick={clear}>
              Cancel
            </Button>
          )}
      </ValidatedForm>
    </ContentCard>
  );
}
