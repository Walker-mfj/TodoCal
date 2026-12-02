"use client";
import { Alert } from "../../../../shared/components/alert/alert";
import { FormField } from "../../../../shared/components/formField/formField";
import { Fieldset } from "../../../../shared/components/fieldset/fieldset";
import { Input } from "../../../../shared/components/input/input";
import { Button } from "../../../../shared/components/button/button";

import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import {
  groupPalette,
  defaultGroupColor,
} from "../../../../shared/constants/colorValues";
import { ContentCard } from "../../../../shared/components/contentCard/contentCard";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./groups.module.css";
const cx = bindStyles(styles);

import { useState } from "react";
import { useConfirm } from "../../../../shared/components/appDialog/appDialog";
import { ValidatedForm } from "../../../../shared/components/validatedForm/validatedForm";
import { useAccountDraft } from "../../../../shared/hooks/useAccountDraft";
import { useCommand } from "../../../../shared/hooks/useCommand";
import type { Execute } from "../../../../shared/api/apiClient";
import type { Group } from "../../../../shared/api/domainTypes";
const palette = groupPalette;
export function Groups({
  owner,
  groups,
  execute,
  disabled,
}: {
  owner: string;
  groups: Group[];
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
        {groups.map((g) => (
          <div className={cx("group-row")} key={g.id}>
            <span className={cx("dot")} style={{ background: g.color }} />
            <strong>{g.name}</strong>
            <Button
              disabled={command.busy || command.uncertain}
              onClick={() => {
                setEditing(g);
                setName(g.name);
                setColor(g.color);
                setCustom(!palette.some(([, hex]) => hex === g.color));
              }}
              className={cx("", true)}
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
                    className={cx("color-swatch", true)}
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
                  className={cx("", true)}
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
          <Button
            type="button"
            disabled={command.busy}
            onClick={clear}
            className={cx("", true)}
          >
            Cancel
          </Button>
        )}
      </ValidatedForm>
    </ContentCard>
  );
}
