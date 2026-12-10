"use client";
import {
  Bell,
  ListTodo,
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
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";
import { Button } from "../../../../shared/components/Button";
import { useSuccessToast } from "../../../../shared/components/Toast";

import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { playTimerSound, timerSounds } from "../../../focus";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
import { TimezonePicker } from "./timezonePicker";
import {
  BrowserPermissionNotice,
  useBrowserPermission,
  NotificationSettings,
  isDeviceChange,
  notificationQueryKey,
  publishPreferences,
  useNotificationQuery,
  type NotificationState,
  type NotificationPreferences,
} from "../../../notifications";
import { errorMessage } from "../../../../shared/api/apiClient";
const cx = bindStyles(styles);

import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { useQueryClient } from "@tanstack/react-query";
import type { Settings } from "../../../../shared/api/domainTypes";
import type { Execute } from "../../../../shared/api/apiClient";
import {
  useDurableMutation,
  useCommandAdmission,
  siblingPreventsSubmit,
} from "../../../../shared/hooks/useDurableMutation";
import { sessionStore } from "../../../../shared/utils/sessionStorage";
import {
  submittedDraft,
  validWorkspaceBody,
  workspaceBody,
  type WorkspaceBody,
  type WorkspaceDraft,
} from "../../utils/workspaceSettings";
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

function sameSettings(a: Settings, b: Settings) {
  return (
    a.appearance === b.appearance &&
    a.timezone === b.timezone &&
    a.focusMinutes === b.focusMinutes &&
    a.shortBreakMinutes === b.shortBreakMinutes &&
    a.longBreakMinutes === b.longBreakMinutes &&
    !!a.autoHideRecurring === !!b.autoHideRecurring &&
    a.sound === b.sound &&
    (a.timerSound ?? "classic") === (b.timerSound ?? "classic") &&
    (a.soundVolume ?? 75) === (b.soundVolume ?? 75)
  );
}

function sameNotifications(
  a: NotificationPreferences,
  b: NotificationPreferences,
) {
  return (
    a.taskStart === b.taskStart &&
    a.deadline === b.deadline &&
    a.focusComplete === b.focusComplete &&
    a.breakComplete === b.breakComplete &&
    a.leadMinutes === b.leadMinutes &&
    a.quietStart === b.quietStart &&
    a.quietEnd === b.quietEnd
  );
}

type Props = {
  owner: string;
  settings: Settings;
  read: Execute;
  execute: Execute;
  publishSettings: (owner: string, settings: Settings) => void;
  disabled: boolean;
  onDirtyChange?: (dirty: boolean) => void;
};
export function SettingsForm(props: Props) {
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
function SettingsEditor({
  owner,
  settings,
  read,
  execute,
  publishSettings,
  disabled,
  state,
  deviceActionsDisabled,
  reload,
  onDirtyChange,
  loadError,
}: Props & {
  state: NotificationState;
  deviceActionsDisabled: boolean;
  reload: () => Promise<NotificationState | null>;
  loadError: string;
}) {
  const permission = useBrowserPermission();
  const client = useQueryClient();
  const [edits, setEdits] = useState<Partial<WorkspaceDraft> | null>(null);
  const deviceAdmission = useCommandAdmission(
    owner,
    "notification-devices",
    isDeviceChange,
  );
  const notificationSection = useRef<HTMLDetailsElement>(null);
  const command = useDurableMutation<WorkspaceBody, WorkspaceDraft>({
    owner,
    operation: "workspace-settings",
    execute,
    validate: validWorkspaceBody,
    readSiblingAdmission: deviceAdmission.read,
    admitted: () => setEdits(null),
    publish: (saved, submitted) => {
      publishSettings(submitted.owner, saved.settings);
      publishPreferences(client, submitted.owner, saved.notifications);
    },
  });
  useEffect(() => {
    // Keep the old form copy for inspection if the saved command is corrupt.
    // Valid legacy commands already contain every submitted field.
    if (!command.blocked)
      sessionStore.removeItem(`focus:form:${owner}:workspace-settings`);
  }, [command.blocked, owner]);
  // Clean groups follow canonical data; dirty groups pin their original revision.
  const settingsEdit =
    edits?.settings && !sameSettings(edits.settings, settings)
      ? edits.settings
      : undefined;
  const notificationEdit =
    edits?.notifications &&
    !sameNotifications(edits.notifications, state.preferences)
      ? edits.notifications
      : undefined;
  const submitted =
    command.record && submittedDraft(command.record.command.body);
  if (
    edits &&
    (edits.settings !== settingsEdit ||
      edits.notifications !== notificationEdit)
  )
    setEdits(
      !settingsEdit && !notificationEdit
        ? null
        : {
            ...(settingsEdit && { settings: settingsEdit }),
            ...(notificationEdit && { notifications: notificationEdit }),
          },
    );
  const combined = submitted ?? {
    settings: settingsEdit ?? settings,
    notifications: notificationEdit ?? state.preferences,
  };
  const draft = combined.settings;
  const isDirty = !!(settingsEdit || notificationEdit);
  useLayoutEffect(() => {
    onDirtyChange?.(isDirty && !command.record);
    return () => onDirtyChange?.(false);
  }, [isDirty, command.record, onDirtyChange]);
  function edit(next: WorkspaceDraft) {
    if (command.record?.status === "rejected") command.dismiss();
    setEdits({
      ...(!sameSettings(next.settings, settings) && {
        settings: next.settings,
      }),
      ...(!sameNotifications(next.notifications, state.preferences) && {
        notifications: next.notifications,
      }),
    });
  }
  const setNotifications = (notifications: NotificationPreferences) =>
    edit({ ...combined, notifications });
  const [devicePending, setDevicePending] = useState(false);
  const notifySuccess = useSuccessToast();
  const actions = usePendingAction();
  const [recoveringKey, setRecoveringKey] = useState<string | null>(null);
  const recoveryKey = command.record?.command.key;
  const recovering = !!recoveringKey && recoveringKey === recoveryKey;
  const [recoveryError, setRecoveryError] = useState("");
  const [playing, setPlaying] = useState<Pick<
    Settings,
    "timerSound" | "soundVolume"
  > | null>(null);
  if (
    playing &&
    (!draft.sound ||
      draft.timerSound !== playing.timerSound ||
      draft.soundVolume !== playing.soundVolume)
  )
    setPlaying(null);
  const previewTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const preview = useRef<AudioContext | null>(null);
  const stopPreview = useRef<(() => void) | null>(null);
  const [previewError, setPreviewError] = useState("");
  useEffect(
    () => () => {
      previewRequest.current?.abort();
      stopPreview.current?.();
      if (previewTimeout.current) clearTimeout(previewTimeout.current);
      preview.current?.close().catch(() => {});
    },
    [],
  );
  useEffect(() => {
    previewRequest.current?.abort();
    stopPreview.current?.();
    if (previewTimeout.current) clearTimeout(previewTimeout.current);
  }, [draft.sound, draft.timerSound, draft.soundVolume]);
  const previewSound = async () => {
    setPreviewError("");
    previewRequest.current?.abort();
    const request = new AbortController();
    previewRequest.current = request;
    try {
      stopPreview.current?.();
      if (previewTimeout.current) clearTimeout(previewTimeout.current);
      preview.current ??= new AudioContext();
      await preview.current.resume();
      if (request.signal.aborted) return;
      stopPreview.current = playTimerSound(
        preview.current,
        draft.timerSound,
        draft.soundVolume ?? 75,
      );
      setPlaying({
        timerSound: draft.timerSound,
        soundVolume: draft.soundVolume,
      });
      previewTimeout.current = setTimeout(() => setPlaying(null), 4800);
    } catch {
      if (request.signal.aborted) return;
      setPreviewError(
        "Sound preview is unavailable in this browser. Please try again.",
      );
    }
  };
  const settingsRevision = useRef(settings.revision);
  useLayoutEffect(() => {
    settingsRevision.current = settings.revision;
  }, [settings.revision]);
  const recoveryRead = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      recoveryRead.current?.abort();
      recoveryRead.current = null;
    },
    [recoveryKey],
  );
  async function recoverDraft(keep: boolean) {
    if (!submitted || !recoveryKey || recoveryRead.current) return;
    const controller = new AbortController();
    recoveryRead.current = controller;
    setRecoveringKey(recoveryKey);
    setRecoveryError("");
    try {
      const [latestSettings, latestNotifications] = await Promise.all([
        read<Settings>("/settings", { owner, signal: controller.signal }),
        reload(),
      ]);
      if (controller.signal.aborted) return;
      if (!latestNotifications)
        throw new Error(
          "Could not load the latest notification preferences. Try again.",
        );
      const preferences =
        client.getQueryData<Pick<NotificationState, "preferences">>(
          notificationQueryKey(owner),
        )?.preferences ?? latestNotifications.preferences;
      publishSettings(owner, latestSettings);
      command.dismiss();
      setEdits(
        keep
          ? {
              settings: {
                ...submitted.settings,
                revision: Math.max(
                  settingsRevision.current,
                  latestSettings.revision,
                ),
              },
              notifications: {
                ...submitted.notifications,
                revision: preferences.revision,
              },
            }
          : null,
      );
    } catch (e) {
      if (!controller.signal.aborted) setRecoveryError(errorMessage(e));
    } finally {
      if (recoveryRead.current === controller) {
        recoveryRead.current = null;
        setRecoveringKey(null);
      }
    }
  }
  const field = (key: keyof Settings, value: string | number | boolean) =>
    edit({ ...combined, settings: { ...draft, [key]: value } });
  const workspaceLocked =
    disabled ||
    recovering ||
    command.busy ||
    command.uncertain ||
    command.conflict ||
    command.blocked;
  const siblingBlocksSave = siblingPreventsSubmit(
    deviceAdmission.state,
    command.uncertain,
  );
  const formDisabled =
    workspaceLocked ||
    devicePending ||
    deviceAdmission.state === "pending" ||
    deviceAdmission.state === "unresolved";
  const saveDisabled =
    disabled ||
    recovering ||
    devicePending ||
    siblingBlocksSave ||
    command.busy ||
    command.conflict ||
    command.blocked ||
    (!isDirty && !command.uncertain);
  const saveStatus = command.uncertain
    ? "Save unconfirmed"
    : command.conflict
      ? "Review changes"
      : command.busy
        ? "Changes submitted"
        : command.error
          ? "Changes could not be saved"
          : null;
  return (
    <ValidatedForm
      onSubmit={(e) => {
        e.preventDefault();
        if (saveDisabled) return;
        const success = () => notifySuccess("Changes saved.");
        if (command.uncertain) return command.retry(success);
        else
          return command.run(
            "/settings/workspace",
            "PATCH",
            workspaceBody(combined),
            success,
          );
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
        <section
          className={cx("group workspace-card")}
          aria-labelledby="task-list-settings"
        >
          <header className={cx("workspace-intro")}>
            <ListTodo
              className={cx("group-icon")}
              size={20}
              aria-hidden="true"
            />
            <h2 id="task-list-settings">Task list</h2>
          </header>
          <FormField label="Auto-hide past recurring tasks" layout="checkbox">
            <Checkbox
              checked={draft.autoHideRecurring ?? false}
              onChange={(event) =>
                field("autoHideRecurring", event.target.checked)
              }
              aria-describedby="auto-hide-hint"
            />
          </FormField>
          <small id="auto-hide-hint" className={cx("task-list-hint")}>
            Hide unfinished occurrences from Your tasks after their day and
            scheduled end. Find them in Hidden tasks or on the calendar.
          </small>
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
            draft={combined.notifications}
            setDraft={setNotifications}
            execute={execute}
            reload={reload}
            disabled={workspaceLocked}
            permissionDenied={permission.blocked}
            deviceActionsDisabled={deviceActionsDisabled}
            readWorkspaceAdmission={command.readAdmission}
            onPendingChange={setDevicePending}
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
                onClick={() => {
                  if (playing) {
                    stopPreview.current?.();
                    if (previewTimeout.current)
                      clearTimeout(previewTimeout.current);
                    setPlaying(null);
                    return;
                  }
                  return previewSound();
                }}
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
      {command.error && (
        <Alert tone="error" role="alert">
          {command.error}
        </Alert>
      )}
      {(command.blocked || command.record?.status === "rejected") && (
        <Button
          type="button"
          onClick={() => {
            command.dismiss();
            setEdits(null);
          }}
        >
          Discard submitted settings
        </Button>
      )}
      {command.conflict && (
        <Alert as="div" tone="info">
          <p>
            Your input is kept. Review the latest settings before applying it
            again.
          </p>
          <div className={cx("conflict-actions")}>
            <Button
              type="button"
              disabled={recovering || disabled}
              onClick={() => actions.run("reapply", () => recoverDraft(true))}
              loading={Boolean(actions.isPending("reapply"))}
            >
              Reapply draft to latest settings
            </Button>
            <Button
              type="button"
              disabled={recovering || disabled}
              onClick={() => actions.run("discard", () => recoverDraft(false))}
              loading={Boolean(actions.isPending("discard"))}
            >
              Discard draft and reload settings
            </Button>
          </div>
        </Alert>
      )}
      {(siblingBlocksSave || devicePending) && (
        <Alert tone="info" role="status">
          {deviceAdmission.state === "blocked"
            ? "A saved notification device change could not be read. Check your devices before discarding the saved request. Your settings edits will be kept."
            : deviceAdmission.state === "unresolved"
              ? "Retry the unconfirmed notification device change before saving settings."
              : "Wait for the notification device action to finish before saving settings."}
          {(deviceAdmission.state === "unresolved" ||
            deviceAdmission.state === "blocked") && (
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
          disabled={!isDirty || formDisabled}
          onClick={() => setEdits(null)}
        >
          Discard
        </Button>
        <Button
          color="primary"
          variant="solid"
          disabled={saveDisabled}
          loading={Boolean(command.busy)}
        >
          {command.uncertain || command.retrying
            ? "Retry save"
            : "Save changes"}
        </Button>
      </div>
    </ValidatedForm>
  );
}
