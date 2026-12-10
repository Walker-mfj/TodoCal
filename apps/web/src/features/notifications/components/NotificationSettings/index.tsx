"use client";
import { handleBackgroundTask } from "../../../../shared/utils/handleBackgroundTask";
import { Alert } from "../../../../shared/components/Alert";
import { FormField } from "../../../../shared/components/FormField";
import { Fieldset } from "../../../../shared/components/Fieldset";
import { Input } from "../../../../shared/components/Input";
import { Checkbox } from "../../../../shared/components/Checkbox";
import { usePendingAction } from "../../../../shared/hooks/usePendingAction";

import { Button } from "../../../../shared/components/Button";
import { useSuccessToast } from "../../../../shared/components/Toast";

import { LoadingRegion } from "../../../../shared/components/LoadingRegion";

import {
  Skeleton,
  SkeletonStack,
} from "../../../../shared/components/Skeleton";
import { useEffect, useId, useRef, useState } from "react";
import {
  useDurableMutation,
  type CommandAdmission,
} from "../../../../shared/hooks/useDurableMutation";
import {
  isDeviceChange,
  subscriptionPath,
  type DeviceChange,
} from "./deviceCommand";
import { errorMessage, type Execute } from "../../../../shared/api/apiClient";
import {
  currentBrowserPushHash,
  subscribeBrowserPush,
  supportsBrowserPush,
} from "../../utils/browserPush";
import { bindStyles } from "../../../../shared/utils/classNames";
import styles from "./index.module.css";
import type { components } from "../../../../shared/api/apiTypes.generated";
export type NotificationPreferences =
  components["schemas"]["NotificationPreferences"];
export type NotificationState = components["schemas"]["NotificationState"];
const cx = bindStyles(styles);

function permissionBlocked() {
  return (
    typeof Notification !== "undefined" && Notification.permission === "denied"
  );
}

export function useBrowserPermission() {
  const [blocked, setBlocked] = useState(permissionBlocked);
  function check() {
    const denied = permissionBlocked();
    setBlocked(denied);
    return denied;
  }
  useEffect(() => {
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return { blocked, check };
}

export function BrowserPermissionNotice({ check }: { check: () => boolean }) {
  const helpId = useId();
  const [help, setHelp] = useState(false);
  const [checked, setChecked] = useState(false);
  return (
    <Alert as="div" tone="warning" className={cx("permission-notice")}>
      <strong>Blocked in browser</strong>
      <p role="status">
        {checked
          ? "Notifications are still blocked in this browser."
          : "Your browser is currently blocking notifications for TodoCal."}
      </p>
      <div className={cx("permission-actions")}>
        <Button
          type="button"
          aria-controls={helpId}
          aria-expanded={help}
          onClick={() => setHelp(!help)}
        >
          {help ? "Hide instructions" : "How to allow"}
        </Button>
        <Button
          type="button"
          color="primary"
          variant="filled"
          onClick={() => setChecked(check())}
        >
          Check again
        </Button>
      </div>
      <p id={helpId} hidden={!help}>
        Open this site's permissions in your browser settings and allow
        notifications. Then return here and select Check again.
      </p>
    </Alert>
  );
}

export function NotificationSettings({
  owner,
  state,
  draft,
  setDraft,
  execute,
  reload,
  disabled,
  deviceActionsDisabled = false,
  permissionDenied = permissionBlocked(),
  onPendingChange,
  readWorkspaceAdmission,
}: {
  owner: string;
  state: NotificationState;
  draft: NotificationPreferences;
  setDraft: (draft: NotificationPreferences) => void;
  execute: Execute;
  reload: () => Promise<NotificationState | null>;
  disabled: boolean;
  deviceActionsDisabled?: boolean;
  permissionDenied?: boolean;
  readWorkspaceAdmission: () => CommandAdmission;
  onPendingChange: (pending: boolean) => void;
}) {
  const devices = state.subscriptions;
  const [inspection, setInspection] = useState<{
    devices: NotificationState["subscriptions"];
    hash: string | null;
  } | null>(null);
  const checking = inspection === null;
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const notifySuccess = useSuccessToast();
  const alive = useRef(false);
  const command = useDurableMutation<DeviceChange, unknown>({
    owner,
    operation: "notification-devices",
    execute,
    validate: isDeviceChange,
    readSiblingAdmission: readWorkspaceAdmission,
  });
  const actions = usePendingAction();
  const preparingRef = useRef(false);
  const refreshing = actions.isPending("refresh-devices");
  const activeCommand =
    command.busy && !command.retrying ? command.record?.command : null;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    const checkDevice = async () => {
      const hash = await currentBrowserPushHash().catch(() => null);
      if (active) setInspection({ devices, hash });
    };
    const check = () => handleBackgroundTask(checkDevice());
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [devices]);
  const pending = preparing || command.busy || command.uncertain || refreshing;
  useEffect(() => {
    onPendingChange(preparing || refreshing);
  }, [preparing, refreshing, onPendingChange]);
  const deviceActionLocked =
    disabled ||
    deviceActionsDisabled ||
    pending ||
    command.blocked ||
    command.conflict;
  const currentDevice = state.subscriptions.find(
    (device) =>
      device.endpointHash === inspection?.hash && device.currentDevice,
  );
  function revokeButton(device: NotificationState["subscriptions"][number]) {
    const path = `${subscriptionPath}/${device.id}`;
    return (
      <Button
        type="button"
        disabled={deviceActionLocked}
        aria-label={`Revoke notifications for ${device.deviceName || "browser"}`}
        onClick={() => {
          setError("");
          return command.run(path, "DELETE", {}, () =>
            notifySuccess("Device notifications revoked."),
          );
        }}
        loading={activeCommand?.path === path}
      >
        Revoke
      </Button>
    );
  }
  async function enable() {
    if (
      deviceActionLocked ||
      inspection?.devices !== devices ||
      preparingRef.current
    )
      return;
    preparingRef.current = true;
    setPreparing(true);
    setError("");
    try {
      const subscription = await subscribeBrowserPush(state.publicKey || "");
      if (!alive.current) return;
      await command.run(subscriptionPath, "POST", subscription, () =>
        notifySuccess("Device notifications enabled."),
      );
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      preparingRef.current = false;
      if (alive.current) setPreparing(false);
    }
  }
  async function refreshDevices() {
    setError("");
    try {
      const latest = await reload();
      if (alive.current && latest) command.dismiss();
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    }
  }
  return (
    <>
      <section
        className={cx("section")}
        aria-labelledby="notifications-heading"
      >
        <h3 id="notifications-heading">Reminders</h3>
        <p className={cx("muted")}>Choose which reminders to receive.</p>
        <div className={cx("device-status")}>
          {checking ? (
            <p style={{ flex: 1, minWidth: 0 }}>
              <LoadingRegion label="Checking this device…" layout="block">
                <SkeletonStack>
                  <Skeleton width="70%" height={20} />
                  <Skeleton width="95%" height={14} />
                </SkeletonStack>
              </LoadingRegion>
            </p>
          ) : currentDevice ? (
            <div>
              <strong>Notifications enabled on this device</strong>
              <p className={cx("muted")}>
                {currentDevice.deviceName || "This browser"}
              </p>
            </div>
          ) : (
            <div>
              <strong>Notifications are off on this device</strong>
              <p className={cx("muted")}>
                Your reminder preferences are saved across devices.
              </p>
            </div>
          )}
          {!checking && currentDevice && revokeButton(currentDevice)}
          {!checking &&
            !currentDevice &&
            !permissionDenied &&
            state.publicKey &&
            supportsBrowserPush() && (
              <Button
                type="button"
                disabled={deviceActionLocked || inspection?.devices !== devices}
                onClick={() => enable()}
                loading={preparing || activeCommand?.method === "POST"}
              >
                Enable on this device
              </Button>
            )}
        </div>
        {!state.publicKey && (
          <p className={cx("muted")}>Notifications are not available yet.</p>
        )}
        {!!state.publicKey && !supportsBrowserPush() && (
          <p>
            Notifications are not supported in this browser. On iOS, install
            TodoCal on your Home Screen first.
          </p>
        )}
        {(error || command.error) && (
          <Alert tone="error" role="alert">
            {error || command.error}
          </Alert>
        )}
        <Fieldset disabled={disabled || pending}>
          <legend className={cx("sr-only")}>Reminder types</legend>
          <div className={cx("reminders")}>
            {(
              [
                ["taskStart", "Scheduled task reminders"],
                ["deadline", "Task deadline reminders"],
                ["focusComplete", "Focus session completed"],
                ["breakComplete", "Break completed"],
              ] as const
            ).map(([key, label]) => (
              <FormField
                label={label}
                key={key}
                layout="checkbox"
                className={cx("check-label")}
              >
                <Checkbox
                  checked={draft[key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [key]: e.target.checked })
                  }
                />
              </FormField>
            ))}
          </div>
          <div className={cx("field-with-hint")}>
            <FormField label="Reminder lead minutes">
              <Input
                type="number"
                min={0}
                max={1440}
                required
                value={draft.leadMinutes}
                onChange={(e) =>
                  setDraft({ ...draft, leadMinutes: +e.target.value })
                }
              />
            </FormField>
            <p className={cx("muted")}>
              Tasks get a reminder at their start and this many minutes
              beforehand. Deadlines use the same lead time.
            </p>
          </div>
          <div className={cx("field-with-hint")}>
            <div className={cx("form-row")}>
              <FormField label="Quiet hours start">
                <Input
                  type="time"
                  value={draft.quietStart}
                  required={!!draft.quietEnd}
                  onChange={(e) =>
                    setDraft({ ...draft, quietStart: e.target.value })
                  }
                />
              </FormField>
              <FormField label="Quiet hours end">
                <Input
                  type="time"
                  value={draft.quietEnd}
                  required={!!draft.quietStart}
                  onChange={(e) =>
                    setDraft({ ...draft, quietEnd: e.target.value })
                  }
                />
              </FormField>
            </div>
            <p className={cx("muted")}>
              Quiet hours use your account timezone. Reminders during quiet
              hours are skipped. Leave both fields empty to turn them off.
            </p>
          </div>
        </Fieldset>
      </section>
      <section className={cx("section")} aria-labelledby="devices-heading">
        <h3 id="devices-heading">Devices</h3>
        <p className={cx("muted")}>
          Device changes take effect immediately. Signing out disables
          notifications for that login.
        </p>
        {state.subscriptions.length === 0 ? (
          <p>No devices enabled.</p>
        ) : (
          <ul className={cx("devices")}>
            {state.subscriptions.map((device) => (
              <li key={device.id}>
                <div>
                  <strong>{device.deviceName || "Browser"}</strong>
                  <p className={cx("muted")}>
                    {device.id === currentDevice?.id ? "This device · " : ""}
                    Enabled {new Date(device.createdAt).toLocaleDateString()}
                  </p>
                </div>
                {device.id !== currentDevice?.id && revokeButton(device)}
              </li>
            ))}
          </ul>
        )}
        {(command.conflict || command.record?.status === "rejected") && (
          <Button
            type="button"
            disabled={disabled || pending}
            onClick={() => actions.run("refresh-devices", refreshDevices)}
            loading={refreshing}
          >
            Refresh devices
          </Button>
        )}
        {command.blocked && (
          <Button type="button" onClick={() => command.dismiss()}>
            Discard saved device change
          </Button>
        )}
        {(command.uncertain || command.retrying) && (
          <Button
            type="button"
            disabled={disabled || command.busy}
            onClick={() =>
              command.retry(() =>
                notifySuccess(
                  command.record?.command.method === "POST"
                    ? "Device notifications enabled."
                    : "Device notifications revoked.",
                ),
              )
            }
            loading={command.retrying}
          >
            Retry unconfirmed device change
          </Button>
        )}
      </section>
    </>
  );
}
