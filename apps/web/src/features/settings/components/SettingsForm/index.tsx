"use client";
import {
  Bell,
  ChevronDown,
  Settings2,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { Alert } from "../../../../shared/components/Alert";
import { ContentCard } from "../../../../shared/components/ContentCard";
import { Collapsible } from "../../../../shared/components/Collapsible";
import { FormField, FormLabel } from "../../../../shared/components/FormField";
import { Fieldset } from "../../../../shared/components/Fieldset";
import { Input } from "../../../../shared/components/Input";
import { Checkbox } from "../../../../shared/components/Checkbox";
import { Select } from "../../../../shared/components/Select";
import { Button } from "../../../../shared/components/Button";
import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import { useRef, type CSSProperties } from "react";
import { timerSounds } from "../../../focus";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
import { TimezonePicker } from "./timezonePicker";
import {
  BrowserPermissionNotice,
  useBrowserPermission,
  NotificationSettings,
  useNotificationQuery,
} from "../../../notifications";
import { errorMessage } from "../../../../shared/api/apiClient";
import { useTimerSoundPreview } from "../../hooks/useTimerSoundPreview";
import {
  useWorkspaceSettings,
  type WorkspaceSettingsOptions,
  type WorkspaceEditorOptions,
} from "../../hooks/useWorkspaceSettings";

const cx = bindStyles(styles);

function SettingsGroupSummary({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <>
      <Icon className={cx("group-icon")} size={20} aria-hidden="true" />
      <span className={cx("group-copy")}>
        <span className={cx("group-title")}>{title}</span>
        <span className={cx("group-description")}>{description}</span>
      </span>
      <ChevronDown
        className={cx("group-chevron")}
        size={18}
        aria-hidden="true"
      />
    </>
  );
}

export function SettingsForm(props: WorkspaceSettingsOptions) {
  const { read, owner } = props;
  const { state, error, reload, deviceActionsDisabled } = useNotificationQuery(
    owner,
    read,
  );
  return (
    <ContentCard>
      <h2>Settings</h2>
      <p className={cx("settings-description")}>
        Manage your workspace, focus routine, and notifications.
      </p>
      {state ? (
        <SettingsEditor
          key={owner}
          {...props}
          state={state}
          deviceActionsDisabled={deviceActionsDisabled}
          reload={reload}
          loadError={error ? errorMessage(error) : ""}
        />
      ) : error ? (
        <>
          <Alert tone="error" variant="plain" role="alert">
            {errorMessage(error)}
          </Alert>
          <Button onClick={() => reload()}>Retry loading settings</Button>
        </>
      ) : (
        <p>
          <LoadingRegion label="Loading settings…" layout="block">
            <SkeletonStack gap="md">
              {[0, 1, 2, 3].map((row) => (
                <SkeletonStack key={row}>
                  <Skeleton width="40%" />
                  <Skeleton height={40} />
                </SkeletonStack>
              ))}
            </SkeletonStack>
          </LoadingRegion>
        </p>
      )}
    </ContentCard>
  );
}
function SettingsEditor(
  props: WorkspaceEditorOptions & {
    deviceActionsDisabled: boolean;
    loadError: string;
  },
) {
  const {
    owner,
    execute,
    disabled,
    state,
    deviceActionsDisabled,
    reload,
    loadError,
  } = props;
  const permission = useBrowserPermission();
  const notificationSection = useRef<HTMLDetailsElement>(null);
  const workspace = useWorkspaceSettings(props);
  const { draft, field, formDisabled, devices, recoveryAction, recoveryError } =
    workspace;
  const { playing, togglePreview, previewError } = useTimerSoundPreview(draft);
  const saveStatus = workspace.uncertain
    ? "Save unconfirmed"
    : workspace.conflict
      ? "Review changes"
      : workspace.busy
        ? "Changes submitted"
        : workspace.error
          ? "Changes could not be saved"
          : null;
  return (
    <ValidatedForm
      onSubmit={(e) => {
        e.preventDefault();
        return workspace.save();
      }}
    >
      <Fieldset disabled={formDisabled}>
        <section className={cx("group workspace-card")}>
          <header className={cx("workspace-intro")}>
            <Settings2
              className={cx("group-icon")}
              size={20}
              aria-hidden="true"
            />
            <div>
              <h2>Workspace</h2>
              <p>These preferences apply after you save.</p>
            </div>
          </header>
          <TimezonePicker
            disabled={formDisabled}
            value={draft.timezone}
            onChange={(zone) => field("timezone", zone)}
          />
          <FormField
            label="Appearance"
            className={cx("appearance-row")}
            after={
              <small id="appearance-hint">
                Choose a comfortable theme for this workspace.
              </small>
            }
          >
            <Select
              aria-describedby="appearance-hint"
              value={draft.appearance}
              onChange={(e) => field("appearance", e.target.value)}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </Select>
          </FormField>
        </section>
      </Fieldset>
      <div className={cx("group")}>
        <Collapsible
          ref={notificationSection}
          className={cx("notification-details")}
          summaryClassName={cx("group-summary")}
          summary={
            <SettingsGroupSummary
              icon={Bell}
              title="Notifications"
              description="Device permission is separate from saved reminder preferences."
            />
          }
        >
          <NotificationSettings
            owner={owner}
            state={state}
            draft={devices.preferences}
            setDraft={devices.setNotifications}
            execute={execute}
            reload={reload}
            disabled={devices.disabled}
            permissionDenied={permission.blocked}
            deviceActionsDisabled={deviceActionsDisabled}
            readWorkspaceAdmission={devices.readWorkspaceAdmission}
            onPendingChange={devices.onPendingChange}
          />
        </Collapsible>
        {permission.blocked && (
          <BrowserPermissionNotice check={permission.check} />
        )}
      </div>
      <Fieldset disabled={formDisabled}>
        <Collapsible
          className={cx("group")}
          summaryClassName={cx("group-summary")}
          summary={
            <SettingsGroupSummary
              icon={Timer}
              title="Focus & sound"
              description={`${draft.focusMinutes} min focus · ${draft.shortBreakMinutes} min short break · ${draft.longBreakMinutes} min long break.\nFocus stays optional; finishing a timer does not mark a task done.`}
            />
          }
        >
          <section className={cx("section")}>
            <h3>Focus & breaks</h3>
            <div className={cx("form-row")}>
              <FormField label="Focus minutes">
                <Input
                  type="number"
                  required
                  min={1}
                  max={180}
                  value={draft.focusMinutes}
                  onChange={(e) => field("focusMinutes", +e.target.value)}
                />
              </FormField>
              <FormField label="Short break minutes">
                <Input
                  type="number"
                  required
                  min={1}
                  max={60}
                  value={draft.shortBreakMinutes}
                  onChange={(e) => field("shortBreakMinutes", +e.target.value)}
                />
              </FormField>
              <FormField label="Long break minutes">
                <Input
                  type="number"
                  required
                  min={1}
                  max={60}
                  value={draft.longBreakMinutes}
                  onChange={(e) => field("longBreakMinutes", +e.target.value)}
                />
              </FormField>
            </div>
          </section>
          <section className={cx("section")}>
            <h3>Sound</h3>
            <FormField
              label="Timer sound"
              layout="checkbox"
              className={cx("check-label")}
            >
              <Checkbox
                checked={draft.sound}
                onChange={(e) => field("sound", e.target.checked)}
              />
            </FormField>
            <FormField label="Completion sound">
              <Select
                value={draft.timerSound ?? "classic"}
                disabled={!draft.sound}
                onChange={(e) => field("timerSound", e.target.value)}
              >
                {timerSounds.map((sound) => (
                  <option key={sound.value} value={sound.value}>
                    {sound.label}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormLabel>
              <span>Sound volume</span>
              <span
                className={cx("volume-slider")}
                style={
                  {
                    "--volume-position": (draft.soundVolume ?? 75) / 100,
                  } as CSSProperties
                }
              >
                <span className={cx("volume-track")}>
                  <span className={cx("volume-value")} aria-hidden="true">
                    {draft.soundVolume ?? 75}%
                  </span>
                  <Input
                    type="range"
                    aria-label="Sound volume"
                    aria-valuetext={`${draft.soundVolume ?? 75}%`}
                    min={0}
                    max={100}
                    step={1}
                    value={draft.soundVolume ?? 75}
                    disabled={!draft.sound}
                    onChange={(e) => field("soundVolume", +e.target.value)}
                  />
                </span>
              </span>
            </FormLabel>
            <div className={cx("field-with-hint")}>
              <Button
                type="button"
                disabled={!draft.sound}
                onClick={togglePreview}
              >
                {playing ? "Stop preview" : "Preview sound"}
              </Button>
              {previewError && (
                <Alert tone="error" variant="plain" role="alert">
                  {previewError}
                </Alert>
              )}
              <p>Play a sound when the timer finishes.</p>
            </div>
          </section>
        </Collapsible>
      </Fieldset>
      {loadError && (
        <Alert tone="error" variant="plain" role="alert">
          {loadError}
          <Button type="button" onClick={() => reload()}>
            Retry loading settings
          </Button>
        </Alert>
      )}
      {recoveryError && (
        <Alert tone="error" variant="plain" role="alert">
          {recoveryError}
        </Alert>
      )}
      {workspace.error && (
        <Alert tone="error" role="alert">
          {workspace.error}
        </Alert>
      )}
      {workspace.canDiscardSubmission && (
        <Button type="button" onClick={workspace.discardSubmission}>
          Discard submitted settings
        </Button>
      )}
      {workspace.conflict && (
        <Alert as="div" tone="info">
          <p>
            Your input is kept. Review the latest settings before applying it
            again.
          </p>
          <div className={cx("conflict-actions")}>
            <Button
              type="button"
              disabled={recoveryAction !== null || disabled}
              onClick={() => workspace.recoverDraft("reapply")}
              loading={recoveryAction === "reapply"}
            >
              Reapply draft to latest settings
            </Button>
            <Button
              type="button"
              disabled={recoveryAction !== null || disabled}
              onClick={() => workspace.recoverDraft("discard")}
              loading={recoveryAction === "discard"}
            >
              Discard draft and reload settings
            </Button>
          </div>
        </Alert>
      )}
      {devices.blockingSave && (
        <Alert tone="info" role="status">
          {devices.admission === "blocked"
            ? "A saved notification device change could not be read. Check your devices before discarding the saved request. Your settings edits will be kept."
            : devices.admission === "unresolved"
              ? "Retry the unconfirmed notification device change before saving settings."
              : "Wait for the notification device action to finish before saving settings."}
          {(devices.admission === "unresolved" ||
            devices.admission === "blocked") && (
            <Button
              type="button"
              onClick={() => {
                const section = notificationSection.current;
                if (section) {
                  section.open = true;
                  section.querySelector("summary")?.focus();
                }
              }}
            >
              Review notification devices
            </Button>
          )}
        </Alert>
      )}
      <div className={cx("save-row")}>
        {saveStatus && <span>{saveStatus}</span>}
        <Button
          type="button"
          disabled={!workspace.isDirty || formDisabled}
          onClick={workspace.discard}
        >
          Discard
        </Button>
        <Button
          color="primary"
          variant="solid"
          disabled={workspace.saveDisabled}
          loading={workspace.busy}
        >
          {workspace.uncertain || workspace.retrying
            ? "Retry save"
            : "Save changes"}
        </Button>
      </div>
    </ValidatedForm>
  );
}
