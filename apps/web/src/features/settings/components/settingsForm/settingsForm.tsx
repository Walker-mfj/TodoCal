"use client";
import { Alert } from "../../../../shared/components/alert/alert";
import { FormField } from "../../../../shared/components/formField/formField";
import { Fieldset } from "../../../../shared/components/fieldset/fieldset";
import { Input } from "../../../../shared/components/input/input";
import { Checkbox } from "../../../../shared/components/checkbox/checkbox";
import { Select } from "../../../../shared/components/select/select";
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";
import { Button } from "../../../../shared/components/button/button";
import { useSuccessToast } from "../../../../shared/components/toast/toast";

import { LoadingRegion } from "../../../../shared/components/loadingRegion/loadingRegion";

import { Skeleton } from "../../../../shared/components/skeleton/skeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { playTimerSound, timerSounds } from "../../../focus";
import { ContentCard } from "../../../../shared/components/contentCard/contentCard";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./settingsForm.module.css";
import { TimezonePicker } from "./timezonePicker";
import {
  NotificationSettings,
  type NotificationState,
  type NotificationPreferences,
} from "../../../notifications";
import { errorMessage } from "../../../../shared/api/apiClient";
const cx = bindStyles(styles);

import { ValidatedForm } from "../../../../shared/components/validatedForm/validatedForm";
import { useAccountDraft } from "../../../../shared/hooks/useAccountDraft";
import type { Settings } from "../../../../shared/api/domainTypes";
import type { Execute } from "../../../../shared/api/apiClient";
import { useCommand } from "../../../../shared/hooks/useCommand";
type Props = {
  owner: string;
  settings: Settings;
  read: Execute;
  execute: Execute;
  refresh: () => unknown;
  disabled: boolean;
};
export function SettingsForm(props: Props) {
  const { read, owner } = props;
  const [state, setState] = useState<NotificationState | null>(null);
  const [error, setError] = useState("");
  const alive = useRef(false);
  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const latest = await read<NotificationState>("/notifications", {
        owner,
      });
      if (alive.current && version === loadVersion.current) {
        setState(latest);
        setError("");
      }
      return latest;
    } catch (e) {
      if (alive.current && version === loadVersion.current)
        setError(errorMessage(e));
      return null;
    }
  }, [read, owner]);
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
            <Button className={cx("", true)} onClick={() => void load()}>
              Retry loading settings
            </Button>
          </>
        ) : (
          <p>
            <LoadingRegion label="Loading settings…">
              {[0, 1, 2, 3].map((row) => (
                <span key={row} style={{ display: "block", marginBlock: 16 }}>
                  <Skeleton width="40%" />
                  <Skeleton width="100%" height={40} />
                </span>
              ))}
            </LoadingRegion>
          </p>
        )}
      </ContentCard>
    );
  return (
    <SettingsEditor {...props} state={state} reload={load} loadError={error} />
  );
}
function SettingsEditor({
  owner,
  settings,
  read,
  execute,
  refresh,
  disabled,
  state,
  reload,
  loadError,
}: Props & {
  state: NotificationState;
  reload: () => Promise<NotificationState | null>;
  loadError: string;
}) {
  const {
    draft: combined,
    setDraft: setCombined,
    ready,
  } = useAccountDraft(`focus:form:${owner}:workspace-settings`, {
    settings,
    notifications: state.preferences,
  });
  const draft = combined.settings;
  const setDraft = (value: Settings | ((old: Settings) => Settings)) =>
    setCombined((old) => ({
      ...old,
      settings: typeof value === "function" ? value(old.settings) : value,
    }));
  const setNotifications = (notifications: NotificationPreferences) =>
    setCombined((old) => ({ ...old, notifications }));
  const [devicePending, setDevicePending] = useState(false);
  const notifySuccess = useSuccessToast();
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
  const command = useCommand<typeof combined>(
    execute,
    `focus:command:${owner}:workspace-settings`,
  );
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
  return (
    <ContentCard>
      <p className={cx("eyebrow")}>MAKE IT YOURS</p>
      <h2>Settings</h2>
      <p className={cx("muted")}>
        Your workspace, focus routine, and reminders in one place.
      </p>
      <ValidatedForm
        onSubmit={(e) => {
          e.preventDefault();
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
            (saved) => {
              setCombined(saved);
              notifySuccess("Changes saved.");
              void refresh();
              void reload();
            },
          );
        }}
      >
        <Fieldset
          disabled={
            !ready ||
            disabled ||
            devicePending ||
            recovering ||
            command.busy ||
            command.uncertain
          }
        >
          <section className={cx("section")}>
            <h3>Workspace</h3>
            <FormField label="Appearance">
              <Select
                value={draft.appearance}
                onChange={(e) => field("appearance", e.target.value)}
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Select>
            </FormField>
            <TimezonePicker
              value={draft.timezone}
              onChange={(zone) => field("timezone", zone)}
            />
            <p className={cx("muted")}>
              Timed tasks and deadlines keep the same actual moments; their
              displayed dates and times change. Date-only tasks and saved
              history keep their dates. Changing timezone can finalize days that
              have ended.
            </p>
          </section>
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
            <FormField
              label="Sound volume"
              after={<span aria-hidden="true">{draft.soundVolume ?? 75}%</span>}
            >
              <Input
                type="range"
                aria-label="Sound volume"
                min={0}
                max={100}
                step={1}
                value={draft.soundVolume ?? 75}
                disabled={!draft.sound}
                onChange={(e) => field("soundVolume", +e.target.value)}
              />
            </FormField>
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
              className={cx("", true)}
            >
              {playing ? "Stop preview" : "Preview sound"}
            </Button>
            {previewError && (
              <Alert tone="error" variant="plain" role="alert">
                {previewError}
              </Alert>
            )}
            <p>
              Play a completion sound while the app is open, independently of
              notification settings.
            </p>
          </section>
        </Fieldset>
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
        <Button
          color="primary"
          variant="solid"
          disabled={
            !ready ||
            disabled ||
            devicePending ||
            recovering ||
            command.busy ||
            command.conflict ||
            !ready
          }
          loading={Boolean(command.busy)}
        >
          {command.uncertain ? "Retry save" : "Save changes"}
        </Button>
      </ValidatedForm>
    </ContentCard>
  );
}
