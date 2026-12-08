import { useCallback, useSyncExternalStore } from "react";
import type { components } from "../../../../shared/api/apiTypes.generated";
import type { Group } from "../../../../shared/api/domainTypes";
import { defaultGroupColor } from "../../../../shared/constants/colorValues";
import type { DurableCommand } from "../../../../shared/hooks/useDurableMutation";
import { sessionStore } from "../../../../shared/utils/sessionStorage";

type Schemas = components["schemas"];
type GroupFields = Schemas["GroupInput"];
export type GroupBody =
  | GroupFields
  | (GroupFields & Schemas["GroupPatch"])
  | Schemas["ExpectedRevision"];
type Command = DurableCommand<GroupBody>;
type GroupDraft = GroupFields & {
  editing: Group | null;
  // Absent on legacy drafts. Null means an ordinary, unsubmitted edit.
  submitted?: string | null;
};
const newGroup: GroupDraft = {
  editing: null,
  name: "",
  color: defaultGroupColor,
  submitted: null,
};
const validColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[a-f\d]{6}$/i.test(value);
const validRevision = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const groupPath =
  /^\/groups\/[a-fA-F\d]{8}-(?:[a-fA-F\d]{4}-){3}[a-fA-F\d]{12}$/;
export function validGroupCommand(
  path: string,
  method: string,
  body: unknown,
): body is GroupBody {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  if (method === "DELETE")
    return (
      groupPath.test(path) &&
      keys.length === 1 &&
      "expectedRevision" in body &&
      validRevision(body.expectedRevision)
    );
  if (
    !("name" in body) ||
    typeof body.name !== "string" ||
    !("color" in body) ||
    !validColor(body.color)
  )
    return false;
  if (method === "POST") return path === "/groups" && keys.length === 2;
  return (
    method === "PATCH" &&
    groupPath.test(path) &&
    keys.length === 3 &&
    "expectedRevision" in body &&
    validRevision(body.expectedRevision)
  );
}
function parseDraft(raw: string | null): GroupDraft | null {
  if (!raw) return null;
  try {
    const value: GroupDraft = JSON.parse(raw);
    if (!value || typeof value.name !== "string" || !validColor(value.color))
      return null;
    const group = value.editing;
    if (
      group !== null &&
      (!group ||
        typeof group.id !== "string" ||
        !groupPath.test(`/groups/${group.id}`) ||
        typeof group.name !== "string" ||
        !validColor(group.color) ||
        !validRevision(group.revision))
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
function matchesInput(draft: GroupDraft, command: Command) {
  const { editing } = draft;
  if (command.method === "DELETE")
    return !!editing && command.path === `/groups/${editing.id}`;
  if (command.method === "POST" && editing) return false;
  if (
    command.method === "PATCH" &&
    (!editing ||
      command.path !== `/groups/${editing.id}` ||
      !("expectedRevision" in command.body) ||
      command.body.expectedRevision !== editing.revision)
  )
    return false;
  return (
    "name" in command.body &&
    draft.name === command.body.name &&
    draft.color === command.body.color
  );
}
export function submittedDraft(command?: Command): GroupDraft {
  if (!command || !("name" in command.body)) return newGroup;
  const { name, color } = command.body;
  const editing =
    "expectedRevision" in command.body
      ? {
          id: command.path.slice("/groups/".length),
          name,
          color,
          revision: command.body.expectedRevision,
        }
      : null;
  return { name, color, editing, submitted: command.key };
}
export function useGroupDraft(owner: string) {
  const key = `focus:form:${owner}:groups`;
  const subscribe = useCallback(
    (listener: () => void) => sessionStore.subscribeKey(key, listener),
    [key],
  );
  const raw = useSyncExternalStore(
    subscribe,
    () => sessionStore.getItem(key),
    () => null,
  );
  const write = (draft: GroupDraft) =>
    sessionStore.setItem(key, JSON.stringify(draft));
  const read = () => parseDraft(sessionStore.getItem(key));
  const finish = (command: Command) => {
    const current = read();
    if (
      current &&
      (current.submitted === command.key ||
        (current.submitted === undefined && matchesInput(current, command)))
    ) {
      write({ ...newGroup, color: current.color });
    }
  };
  return {
    stored: parseDraft(raw),
    read,
    edit: (draft: GroupDraft) => write({ ...draft, submitted: null }),
    admitted: (command: Command) => {
      const current = read();
      if (current && matchesInput(current, command))
        write({ ...current, submitted: command.key });
    },
    finish,
  };
}
