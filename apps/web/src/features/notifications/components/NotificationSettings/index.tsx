"use client";
import { Collapsible } from "../../../../shared/components/Collapsible";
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
import { useEffect, useRef, useState } from "react";
import { useCommand } from "../../../../shared/hooks/useCommand";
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

export function NotificationSettings({
  owner,
  state,
  draft,
  setDraft,
  execute,
  reload,
  disabled,
  onPendingChange,
}: {
  owner: string;
  state: NotificationState;
  draft: NotificationPreferences;
  setDraft: (draft: NotificationPreferences) => void;
  execute: Execute;
  reload: () => Promise<unknown>;
  disabled: boolean;
  onPendingChange: (pending: boolean) => void;
}) {
  const [localHash, setLocalHash] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const notifySuccess = useSuccessToast();
  const alive = useRef(false);
  const command = useCommand(
    execute,
    `focus:command:${owner}:notification-devices`,
  );
  const actions = usePendingAction();
  const runCommand = (...args: Parameters<typeof command.run>) =>
    actions.run(`${args[1]}:${args[0]}`, () => command.run(...args));

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const hash = await currentBrowserPushHash();
        if (active) setLocalHash(hash);
      } catch {
        if (active) setLocalHash(null);
      } finally {
        if (active) setChecking(false);
      }
    };
    void check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [state]);
  const pending = preparing || command.busy || command.uncertain;
  useEffect(() => {
    onPendingChange(pending);
  }, [pending, onPendingChange]);
  const busy = disabled || pending;
  const currentDevice = state.subscriptions.find(
    (device) => device.endpointHash === localHash && device.currentDevice,
  );
  function revokeButton(device: NotificationState["subscriptions"][number]) {
    return (
      <Button
        type="button"
        disabled={busy}
        aria-label={`Revoke notifications for ${device.deviceName || "browser"}`}
        onClick={() =>
          void runCommand(
            `/notifications/subscriptions/${device.id}`,
            "DELETE",
            {},
            () => {
              notifySuccess("Device notifications revoked.");
              void reload();
            },
          )
        }
        loading={Boolean(
          actions.isPending(`DELETE:/notifications/subscriptions/${device.id}`),
        )}
      >
        Revoke
      </Button>
    );
  }
  async function enable() {
    setPreparing(true);
    setError("");
    try {
      const subscription = await subscribeBrowserPush(state.publicKey || "");
      if (!alive.current) return;
      await runCommand(
        "/notifications/subscriptions",
        "POST",
        subscription,
        () => {
          notifySuccess("Device notifications enabled.");
          void reload();
        },
      );
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      if (alive.current) setPreparing(false);
    }
  }
  return (
    <>
      <section
        className={cx("section")}
        aria-labelledby="notifications-heading"
      >
        <h3 id="notifications-heading">Notifications</h3>
        <p className={cx("muted")}>
          Choose your reminders. Enable each device separately to receive them
          when TodoCal is closed.
        </p>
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
            state.publicKey &&
            supportsBrowserPush() && (
              <Button
                type="button"
                disabled={busy}
                onClick={() => void enable()}
                loading={Boolean(preparing)}
              >
                Enable on this device
              </Button>
            )}
        </div>
        {!state.publicKey && (
          <p className={cx("muted")}>
            Background notifications are not configured yet.
          </p>
        )}
        {!!state.publicKey && !supportsBrowserPush() && (
          <p>
            This browser does not support background notifications. On iOS,
            install TodoCal on your Home Screen first.
          </p>
        )}
        {typeof Notification !== "undefined" &&
          Notification.permission === "denied" && (
            <p>
              Notifications are blocked in browser settings. Allow notifications
              there, then enable this device.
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
            Quiet hours use your account timezone. Reminders during quiet hours
            are skipped. Leave both fields empty to turn them off.
          </p>
        </Fieldset>
        <Collapsible className={cx("details")} summary="About delivery">
          <p>
            Delivery can be delayed by your browser or network. Reminders never
            start a timer. When TodoCal is open, the timer can also show a
            browser notification if permission is granted, independently of
            these reminder preferences. Both may appear. Block site
            notifications in your browser to stop both. Timer sound is
            controlled separately above.
          </p>
        </Collapsible>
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
        {command.conflict && (
          <Button
            type="button"
            disabled={busy}
            onClick={() =>
              void actions.run("refresh-devices", async () => {
                await reload();
                command.dismissError();
              })
            }
            loading={Boolean(actions.isPending("refresh-devices"))}
          >
            Refresh devices
          </Button>
        )}
        {command.uncertain && (
          <Button
            type="button"
            disabled={disabled || command.busy}
            onClick={() => void runCommand("", "", {}, () => void reload())}
            loading={Boolean(actions.isPending(":"))}
          >
            Retry unconfirmed device change
          </Button>
        )}
      </section>
    </>
  );
}
