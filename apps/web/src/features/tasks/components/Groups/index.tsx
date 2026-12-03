"use client";
import { Alert } from "../../../../shared/components/Alert";
import { FormField } from "../../../../shared/components/FormField";
import { Fieldset } from "../../../../shared/components/Fieldset";
import { Input } from "../../../../shared/components/Input";
import { Button } from "../../../../shared/components/Button";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";
import { Skeleton } from "../../../../shared/components/Skeleton";

import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import {
  groupPalette,
  defaultGroupColor,
} from "../../../../shared/constants/colorValues";
import { ContentCard } from "../../../../shared/components/ContentCard";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
const cx = bindStyles(styles);

import { useState } from "react";
import { useConfirm } from "../../../../shared/components/AppDialog";
import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { useAccountDraft } from "../../../../shared/hooks/useAccountDraft";
import { useCommand } from "../../../../shared/hooks/useCommand";
import { errorMessage, type Execute } from "../../../../shared/api/apiClient";
import type { Group } from "../../../../shared/api/domainTypes";
const palette = groupPalette;
export function Groups({
  owner,
  groups,
  loading = false,
  error,
  execute,
  disabled,
}: {
  owner: string;
  groups: Group[] | undefined;
  loading?: boolean;
  error?: unknown;
  execute: Execute;
  disabled: boolean;
}) {
  const confirm = useConfirm();
  const [custom, setCustom] = useState(false);
  const { draft, setDraft, ready } = useAccountDraft<{
    editing: Group | null;
    name: string;
    color: string;
  }>(`focus:form:${owner}:groups`, {
    editing: null,
    name: "",
    color: defaultGroupColor,
  });
  const { editing, name, color } = draft;
  const setEditing = (editing: Group | null) =>
    setDraft((d) => ({ ...d, editing }));
  const setName = (name: string) => setDraft((d) => ({ ...d, name }));
  const setColor = (color: string) => setDraft((d) => ({ ...d, color }));
  const command = useCommand(execute, `focus:command:${owner}:groups`);
  const actions = usePendingAction();
  const runCommand = (...args: Parameters<typeof command.run>) =>
    actions.run(`${args[1]}:${args[0]}`, () => command.run(...args));

  const clear = () => {
    setEditing(null);
    setName("");
  };
  return (
    <ContentCard>
      <p className={cx("eyebrow")}>ROOM FOR EVERY PART OF LIFE</p>
      <h2>Groups</h2>
      <p className={cx("muted")}>
        Deleting a group keeps its tasks and their history.
      </p>
      <div className={cx("group-list")}>
        {error != null && <Alert tone="error">{errorMessage(error)}</Alert>}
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
                disabled={command.busy || command.uncertain}
                onClick={() => {
                  setEditing(g);
                  setName(g.name);
                  setColor(g.color);
                  setCustom(!palette.some(([, hex]) => hex === g.color));
                }}
              >
                Edit
              </Button>
              <Button
                color="danger"
                disabled={disabled || command.busy || command.uncertain}
                onClick={async () => {
                  if (
                    await confirm(
                      `Delete group “${g.name}”? Tasks will be kept.`,
                      {
                        title: "Delete group?",
                        confirmLabel: "Delete group",
                        destructive: true,
                      },
                    )
                  )
                    void runCommand(
                      `/groups/${g.id}`,
                      "DELETE",
                      { expectedRevision: g.revision },
                      clear,
                    );
                }}
                loading={Boolean(actions.isPending(`DELETE:/groups/${g.id}`))}
              >
                Delete
              </Button>
            </div>
          </div>
        ))}
      </div>
      <h3>{editing ? "Edit group" : "New group"}</h3>
      <ValidatedForm
        onSubmit={(e) => {
          e.preventDefault();
          void runCommand(
            editing ? `/groups/${editing.id}` : "/groups",
            editing ? "PATCH" : "POST",
            {
              name,
              color,
              ...(editing ? { expectedRevision: editing.revision } : {}),
            },
            clear,
          );
        }}
      >
        <Fieldset disabled={disabled || command.busy || command.uncertain}>
          <div className={cx("form-row")}>
            <FormField label="Group name">
              <Input
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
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
                      setColor(hex);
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
                    onChange={(e) => setColor(e.target.value)}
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
        <Button
          color="primary"
          variant="solid"
          disabled={disabled || command.busy || !ready}
          loading={Boolean(
            actions.isPending("POST:/groups") ||
            actions.isPending(`PATCH:/groups/${editing?.id}`),
          )}
        >
          {command.uncertain
            ? "Retry request"
            : editing
              ? "Save group"
              : "Create group"}
        </Button>
        {editing && !command.uncertain && (
          <Button type="button" disabled={command.busy} onClick={clear}>
            Cancel
          </Button>
        )}
      </ValidatedForm>
    </ContentCard>
  );
}
