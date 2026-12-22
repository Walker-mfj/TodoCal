"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { errorMessage, type Execute } from "../../../shared/api/apiClient";
import type { Settings } from "../../../shared/api/domainTypes";
import { useSuccessToast } from "../../../shared/components/Toast";
import {
  useDurableMutation,
  useCommandAdmission,
  siblingPreventsSubmit,
} from "../../../shared/hooks/useDurableMutation";
import { sessionStore } from "../../../shared/utils/sessionStorage";
import {
  isDeviceChange,
  notificationQueryKey,
  publishPreferences,
  type NotificationState,
  type NotificationPreferences,
} from "../../notifications";
import {
  sameSettings,
  sameNotifications,
  submittedDraft,
  validWorkspaceBody,
  workspaceBody,
  type WorkspaceBody,
  type WorkspaceDraft,
} from "../utils/workspaceSettings";

export type WorkspaceSettingsOptions = {
  owner: string;
  settings: Settings;
  read: Execute;
  execute: Execute;
  publishSettings: (owner: string, settings: Settings) => void;
  disabled: boolean;
  onDirtyChange?: (dirty: boolean) => void;
};

export type WorkspaceEditorOptions = WorkspaceSettingsOptions & {
  state: NotificationState;
  reload: () => Promise<NotificationState | null>;
};

type RecoveryAction = "reapply" | "discard";

export function useWorkspaceSettings({
  owner,
  settings,
  read,
  execute,
  publishSettings,
  disabled,
  state,
  reload,
  onDirtyChange,
}: WorkspaceEditorOptions) {
  const client = useQueryClient();
  const [edits, setEdits] = useState<Partial<WorkspaceDraft> | null>(null);
  const deviceAdmission = useCommandAdmission(
    owner,
    "notification-devices",
    isDeviceChange,
  );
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
  const [recovery, setRecovery] = useState<{
    key: string;
    action: RecoveryAction;
  } | null>(null);
  const recoveryKey = command.record?.command.key;
  const recoveryAction =
    recovery && recovery.key === recoveryKey ? recovery.action : null;
  const recovering = recoveryAction !== null;
  const [recoveryError, setRecoveryError] = useState("");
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
  async function recoverDraft(action: RecoveryAction) {
    if (!submitted || !recoveryKey || recoveryRead.current) return;
    const controller = new AbortController();
    recoveryRead.current = controller;
    setRecovery({ key: recoveryKey, action });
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
        action === "reapply"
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
        setRecovery(null);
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

  function save() {
    if (saveDisabled) return;
    const success = () => notifySuccess("Changes saved.");
    if (command.uncertain) return command.retry(success);
    return command.run(
      "/settings/workspace",
      "PATCH",
      workspaceBody(combined),
      success,
    );
  }

  return {
    draft,
    field,
    isDirty,
    formDisabled,
    discard: () => setEdits(null),
    save,
    saveDisabled,
    busy: command.busy,
    uncertain: command.uncertain,
    retrying: command.retrying,
    error: command.error,
    canDiscardSubmission:
      command.blocked || command.record?.status === "rejected",
    discardSubmission: () => {
      command.dismiss();
      setEdits(null);
    },
    conflict: command.conflict,
    recoverDraft,
    recoveryAction,
    recoveryError,
    devices: {
      preferences: combined.notifications,
      setNotifications,
      disabled: workspaceLocked,
      readWorkspaceAdmission: command.readAdmission,
      onPendingChange: setDevicePending,
      blockingSave: siblingBlocksSave || devicePending,
      admission: deviceAdmission.state,
    },
  };
}
