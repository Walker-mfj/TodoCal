import type { operations } from "../../../shared/api/apiTypes.generated";
import { timerSounds } from "../../focus";

type Update = operations["updateWorkspaceSettings"];
export type WorkspaceDraft =
  Update["responses"][200]["content"]["application/json"];
type Request = Update["requestBody"]["content"]["application/json"];
// The editor submits both groups in full. revision is read-only in the API.
export type WorkspaceBody = {
  settings: Required<
    Omit<
      Request["settings"],
      "timerSound" | "soundVolume" | "autoHideRecurring"
    >
  > &
    Partial<
      Pick<
        Request["settings"],
        "timerSound" | "soundVolume" | "autoHideRecurring"
      >
    >;
  notifications: Omit<Request["notifications"], "revision">;
};

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validWorkspaceBody(
  path: string,
  method: string,
  body: unknown,
): body is WorkspaceBody {
  if (
    path !== "/settings/workspace" ||
    method !== "PATCH" ||
    !object(body) ||
    Object.keys(body).length !== 2
  )
    return false;
  const { settings, notifications } = body;
  return (
    object(settings) &&
    Object.keys(settings).every((key) =>
      [
        "timezone",
        "appearance",
        "autoHideRecurring",
        "focusMinutes",
        "shortBreakMinutes",
        "longBreakMinutes",
        "sound",
        "timerSound",
        "soundVolume",
        "expectedRevision",
      ].includes(key),
    ) &&
    typeof settings["timezone"] === "string" &&
    (settings["appearance"] === "light" || settings["appearance"] === "dark") &&
    Number.isSafeInteger(settings["focusMinutes"]) &&
    Number.isSafeInteger(settings["shortBreakMinutes"]) &&
    Number.isSafeInteger(settings["longBreakMinutes"]) &&
    (settings["autoHideRecurring"] === undefined ||
      typeof settings["autoHideRecurring"] === "boolean") &&
    typeof settings["sound"] === "boolean" &&
    (settings["timerSound"] === undefined ||
      timerSounds.some((sound) => sound.value === settings["timerSound"])) &&
    (settings["soundVolume"] === undefined ||
      Number.isSafeInteger(settings["soundVolume"])) &&
    Number.isSafeInteger(settings["expectedRevision"]) &&
    object(notifications) &&
    Object.keys(notifications).length === 8 &&
    typeof notifications["taskStart"] === "boolean" &&
    typeof notifications["deadline"] === "boolean" &&
    typeof notifications["focusComplete"] === "boolean" &&
    typeof notifications["breakComplete"] === "boolean" &&
    Number.isSafeInteger(notifications["leadMinutes"]) &&
    typeof notifications["quietStart"] === "string" &&
    typeof notifications["quietEnd"] === "string" &&
    Number.isSafeInteger(notifications["expectedRevision"])
  );
}

export function workspaceBody(draft: WorkspaceDraft): WorkspaceBody {
  const { revision, ...settings } = draft.settings;
  const { revision: notificationRevision, ...notifications } =
    draft.notifications;
  return {
    settings: {
      ...settings,
      timerSound: settings.timerSound ?? "classic",
      soundVolume: settings.soundVolume ?? 75,
      expectedRevision: revision,
    },
    notifications: { ...notifications, expectedRevision: notificationRevision },
  };
}

export function submittedDraft(body: WorkspaceBody): WorkspaceDraft {
  const { expectedRevision, ...settings } = body.settings;
  const { expectedRevision: notificationRevision, ...notifications } =
    body.notifications;
  return {
    settings: {
      ...settings,
      timerSound: settings.timerSound ?? "classic",
      soundVolume: settings.soundVolume ?? 75,
      revision: expectedRevision,
    },
    notifications: { ...notifications, revision: notificationRevision },
  };
}

export function sameSettings(
  a: WorkspaceDraft["settings"],
  b: WorkspaceDraft["settings"],
) {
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

export function sameNotifications(
  a: WorkspaceDraft["notifications"],
  b: WorkspaceDraft["notifications"],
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
