"use client";
import { Bell, ChevronDown, Settings2, Timer } from "lucide-react";
import { Alert } from "../../../../shared/components/Alert";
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
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { playTimerSound, timerSounds } from "../../../focus";
import { ContentCard } from "../../../../shared/components/ContentCard";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
import { TimezonePicker } from "./timezonePicker";
import {
  NotificationSettings,
  type NotificationState,
  type NotificationPreferences,
} from "../../../notifications";
import { errorMessage } from "../../../../shared/api/apiClient";
const cx = bindStyles(styles);

import { ValidatedForm } from "../../../../shared/components/ValidatedForm";
import { useAccountDraft } from "../../../../shared/hooks/useAccountDraft";
import type { Settings } from "../../../../shared/api/domainTypes";
import type { Execute } from "../../../../shared/api/apiClient";
import { useCommand } from "../../../../shared/hooks/useCommand";
function SettingsGroupSummary({
  title,
  description,
  icon: Icon,
}: {
  title: string;
  description: string;
  icon: typeof Settings2;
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

type WorkspaceDraft = {
  settings: Settings;
  notifications: NotificationPreferences;
};

function sameSettings(a: Settings, b: Settings) {
  return (
    a.appearance === b.appearance &&
    a.timezone === b.timezone &&
    a.focusMinutes === b.focusMinutes &&
    a.shortBreakMinutes === b.shortBreakMinutes &&
    a.longBreakMinutes === b.longBreakMinutes &&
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
  disabled: boolean;
};
export function SettingsForm(props: Props) {
  const { read, owner } = props;
  const [state, setState] = useState<NotificationState | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<WorkspaceDraft | null>(null);
  const notifySuccess = useSuccessToast();
  const alive = useRef(false);
  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const latest = await read<NotificationState>("/notifications", {
        owner,
      });
      if (alive.current && version === loadVersion.current) {
        setState((previous) =>
          previous &&
          previous.preferences.revision > latest.preferences.revision
            ? { ...latest, preferences: previous.preferences }
            : latest,
        );
        setError("");
      }
      return latest;
    } catch (e) {
      if (alive.current && version === loadVersion.current)
        setError(errorMessage(e));
      return null;
    }
  }, [read, owner]);
  const acceptSaved = (response: WorkspaceDraft) => {
    setSaved(response);
    setState((previous) =>
      previous &&
      previous.preferences.revision <= response.notifications.revision
        ? { ...previous, preferences: response.notifications }
        : previous,
    );
    notifySuccess("Changes saved.");
    void load();
  };
  const command = useCommand<WorkspaceDraft>(
    props.execute,
    `focus:command:${owner}:workspace-settings`,
    acceptSaved,
  );
  useEffect(() => {
    alive.current = true;
    void load();
    const onReturn = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel("focus-calendar");
    if (channel) channel.onmessage = onReturn;
    return () => {
      alive.current = false;
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      channel?.close();
    };
  }, [load]);
  if (!state)
    return (
      <ContentCard>
        <h2>Settings</h2>
        {error ? (
          <>
            <Alert tone="error" variant="plain" role="alert">
              {error}
            </Alert>
            <Button onClick={() => void load()}>Retry loading settings</Button>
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
  return (
    <SettingsEditor
      {...props}
      state={state}
      reload={load}
      loadError={error}
      command={command}
      saved={saved}
      acceptSaved={acceptSaved}
    />
  );
}
function SettingsEditor({
  owner,
  settings,
  read,
  execute,
  disabled,
  state,
  reload,
  loadError,
  command,
  saved,
  acceptSaved,
}: Props & {
  state: NotificationState;
  reload: () => Promise<NotificationState | null>;
  loadError: string;
  command: ReturnType<typeof useCommand<WorkspaceDraft>>;
  saved: WorkspaceDraft | null;
  acceptSaved: (response: WorkspaceDraft) => void;
}) {
  const commandKey = `focus:command:${owner}:workspace-settings`;
  const [baseline, setBaseline] = useState<WorkspaceDraft>({
    settings,
    notifications: state.preferences,
  });
  const {
    draft: combined,
    setDraft: setCombined,
    ready,
  } = useAccountDraft(
    `focus:form:${owner}:workspace-settings`,
    { settings, notifications: state.preferences },
    commandKey,
  );
  const isDirty =
    !sameSettings(combined.settings, baseline.settings) ||
    !sameNotifications(combined.notifications, baseline.notifications);
  const draft = combined.settings;
  // Rebase each group as soon as its values match the current baseline.
  // Do this in the edit update, not a later effect: the next edit must
  // inherit the new revision even when the server has not refetched again.
  const setDraft = (value: Settings | ((old: Settings) => Settings)) =>
    setCombined((old) => {
      const next = typeof value === "function" ? value(old.settings) : value;
      return {
        ...old,
        settings: sameSettings(next, baseline.settings)
          ? baseline.settings
          : next,
      };
    });
  const setNotifications = (notifications: NotificationPreferences) =>
    setCombined((old) => ({
      ...old,
      notifications: sameNotifications(notifications, baseline.notifications)
        ? baseline.notifications
        : notifications,
    }));
  const [devicePending, setDevicePending] = useState(false);
  const actions = usePendingAction();
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [playing, setPlaying] = useState(false);
  const previewTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewGeneration = useRef(0);
  const preview = useRef<AudioContext | null>(null);
  const stopPreview = useRef<(() => void) | null>(null);
  const [previewError, setPreviewError] = useState("");
  useEffect(
    () => () => {
      previewGeneration.current++;
      stopPreview.current?.();
      if (previewTimeout.current) clearTimeout(previewTimeout.current);
      void preview.current?.close().catch(() => {});
    },
    [],
  );
  useEffect(() => {
    previewGeneration.current++;
    stopPreview.current?.();
    if (previewTimeout.current) clearTimeout(previewTimeout.current);
    setPlaying(false);
  }, [draft.sound, draft.timerSound, draft.soundVolume]);
  const previewSound = async () => {
    setPreviewError("");
    const generation = ++previewGeneration.current;
    try {
      stopPreview.current?.();
      if (previewTimeout.current) clearTimeout(previewTimeout.current);
      preview.current ??= new AudioContext();
      await preview.current.resume();
      if (generation !== previewGeneration.current) return;
      stopPreview.current = playTimerSound(
        preview.current,
        draft.timerSound,
        draft.soundVolume ?? 75,
      );
      setPlaying(true);
      previewTimeout.current = setTimeout(() => setPlaying(false), 4800);
    } catch {
      if (generation !== previewGeneration.current) return;
      setPreviewError(
        "Sound preview is unavailable in this browser. Please try again.",
      );
    }
  };
  // Ignore stale refetches after a successful save. Refresh clean fields
  // without overwriting a local edit or advancing its expected revision.
  useEffect(() => {
    if (
      !ready ||
      recovering ||
      command.busy ||
      command.uncertain ||
      command.conflict
    )
      return;
    const latest = {
      settings:
        settings.revision > baseline.settings.revision
          ? settings
          : baseline.settings,
      notifications:
        state.preferences.revision > baseline.notifications.revision
          ? state.preferences
          : baseline.notifications,
    };
    if (
      latest.settings === baseline.settings &&
      latest.notifications === baseline.notifications
    )
      return;
    setCombined((old) => ({
      settings:
        sameSettings(old.settings, baseline.settings) ||
        sameSettings(old.settings, latest.settings)
          ? latest.settings
          : old.settings,
      notifications:
        sameNotifications(old.notifications, baseline.notifications) ||
        sameNotifications(old.notifications, latest.notifications)
          ? latest.notifications
          : old.notifications,
    }));
    setBaseline(latest);
  }, [
    baseline,
    settings,
    state.preferences,
    ready,
    recovering,
    command.busy,
    command.uncertain,
    command.conflict,
    setCombined,
  ]);
  // A successful command may have settled during notification loading.
  // Apply its canonical response after draft restoration, once per response.
  useEffect(() => {
    if (!ready || !saved) return;
    setBaseline(saved);
    setCombined(saved);
  }, [ready, saved, setCombined]);

  async function recoverDraft(keep: boolean) {
    setRecovering(true);
    setRecoveryError("");
    try {
      const [latestSettings, latestNotifications] = await Promise.all([
        read<Settings>("/settings", { owner }),
        reload(),
      ]);
      if (!latestNotifications)
        throw new Error(
          "Could not load the latest notification preferences. Try again.",
        );
      setBaseline({
        settings: latestSettings,
        notifications: latestNotifications.preferences,
      });
      setCombined((old) =>
        keep
          ? {
              settings: { ...old.settings, revision: latestSettings.revision },
              notifications: {
                ...old.notifications,
                revision: latestNotifications.preferences.revision,
              },
            }
          : {
              settings: latestSettings,
              notifications: latestNotifications.preferences,
            },
      );
      command.dismissError();
    } catch (e) {
      setRecoveryError(errorMessage(e));
    } finally {
      setRecovering(false);
    }
  }
  const field = (key: keyof Settings, value: string | number | boolean) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const formDisabled =
    !ready ||
    disabled ||
    devicePending ||
    recovering ||
    command.busy ||
    command.uncertain;
  const saveDisabled =
    !ready ||
    disabled ||
    devicePending ||
    recovering ||
    command.busy ||
    command.conflict ||
    (!isDirty && !command.uncertain);
  return (
    <ContentCard>
      <h2>Settings</h2>
      <p className={cx("settings-description")}>
        Manage your workspace, focus routine, and notifications.
      </p>
      <ValidatedForm
        onSubmit={(e) => {
          e.preventDefault();
          if (saveDisabled) return;
          const { revision, ...body } = draft;
          const { revision: notificationRevision, ...notifications } =
            combined.notifications;
          void command.run(
            "/settings/workspace",
            "PATCH",
            {
              settings: {
                ...body,
                soundVolume: body.soundVolume ?? 75,
                expectedRevision: revision,
              },
              notifications: {
                ...notifications,
                expectedRevision: notificationRevision,
              },
            },
            acceptSaved,
          );
        }}
      >
        <Fieldset disabled={formDisabled}>
          <Collapsible
            className={cx("group")}
            summaryClassName={cx("group-summary")}
            summary={
              <SettingsGroupSummary
                title="General"
                description="Appearance and timezone"
                icon={Settings2}
              />
            }
            defaultOpen
          >
            <section className={cx("section")}>
              <FormField label="Appearance">
                <Select
                  value={draft.appearance}
                  onChange={(e) => field("appearance", e.target.value)}
                >
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </Select>
              </FormField>
              <div className={cx("field-with-hint")}>
                <TimezonePicker
                  disabled={formDisabled}
                  value={draft.timezone}
                  onChange={(zone) => field("timezone", zone)}
                />
                <p className={cx("muted")}>
                  Timed tasks and deadlines keep the same actual moments; their
                  displayed dates and times change. Date-only tasks and saved
                  history keep their dates. Changing timezone can finalize days
                  that have ended.
                </p>
              </div>
            </section>
          </Collapsible>
          <Collapsible
            className={cx("group")}
            summaryClassName={cx("group-summary")}
            summary={
              <SettingsGroupSummary
                title="Focus & sound"
                description="Timer duration, breaks and completion sound"
                icon={Timer}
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
                    onChange={(e) =>
                      field("shortBreakMinutes", +e.target.value)
                    }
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
                      setPlaying(false);
                    } else void previewSound();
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
        <Collapsible
          className={cx("group")}
          summaryClassName={cx("group-summary")}
          summary={
            <SettingsGroupSummary
              title="Notifications"
              description="Reminders, quiet hours and devices"
              icon={Bell}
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
            disabled={
              !ready ||
              disabled ||
              recovering ||
              command.busy ||
              command.uncertain
            }
            onPendingChange={setDevicePending}
          />
        </Collapsible>
        {loadError && (
          <Alert tone="error" variant="plain" role="alert">
            {loadError}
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
                onClick={() =>
                  void actions.run("reapply", () => recoverDraft(true))
                }
                loading={Boolean(actions.isPending("reapply"))}
              >
                Reapply draft to latest settings
              </Button>
              <Button
                type="button"
                disabled={recovering || disabled}
                onClick={() =>
                  void actions.run("discard", () => recoverDraft(false))
                }
                loading={Boolean(actions.isPending("discard"))}
              >
                Discard draft and reload settings
              </Button>
            </div>
          </Alert>
        )}
        <div className={cx("save-row")}>
          <Button
            color="primary"
            variant="solid"
            disabled={saveDisabled}
            loading={Boolean(command.busy)}
          >
            {command.uncertain ? "Retry save" : "Save changes"}
          </Button>
        </div>
      </ValidatedForm>
    </ContentCard>
  );
}
