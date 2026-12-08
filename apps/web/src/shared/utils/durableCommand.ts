export type Operation =
  | "workspace-settings"
  | "groups"
  | "notification-devices";
export type DurableCommand<T> = {
  operation: Operation;
  owner: string;
  path: string;
  method: string;
  body: T;
  key: string;
};
type RecordState<T> = {
  schemaVersion: 1;
  command: DurableCommand<T>;
  status: "unresolved" | "conflict" | "rejected";
  message?: string;
};
export type Validator<T> = (
  path: string,
  method: string,
  body: unknown,
) => body is T;
export const storageKey = (owner: string, operation: Operation) =>
  `focus:command:${owner}:${operation}`;
export const mutationKey = (owner: string, operation: Operation) =>
  [owner, operation] as const;

// A nonempty value that does not decode stays in storage for explicit discard.
export function decodeCommand<T>(
  raw: string | null,
  owner: string,
  operation: Operation,
  validate: Validator<T>,
): RecordState<T> | null {
  if (raw === null) return null;
  try {
    const saved = JSON.parse(raw);
    // Legacy useCommand serialized {path,options} under the same owner key.
    const legacy = saved.schemaVersion === undefined && saved.options;
    const command = legacy
      ? {
          owner,
          operation,
          path: saved.path,
          method: saved.options.method,
          key: saved.options.key,
          body: saved.options.body,
        }
      : saved.command;
    const status = legacy ? "unresolved" : saved.status;
    if (
      (!legacy && saved.schemaVersion !== 1) ||
      (legacy &&
        saved.options.owner !== undefined &&
        saved.options.owner !== owner) ||
      Object.keys(command).some(
        (field) =>
          !["owner", "operation", "path", "method", "body", "key"].includes(
            field,
          ),
      ) ||
      command.owner !== owner ||
      command.operation !== operation ||
      typeof command.key !== "string" ||
      command.key.length < 16 ||
      command.key.length > 128 ||
      /[^\x21-\x7e]/.test(command.key) ||
      typeof command.path !== "string" ||
      typeof command.method !== "string" ||
      !validate(command.path, command.method, command.body) ||
      !["unresolved", "conflict", "rejected"].includes(status) ||
      (saved.message !== undefined && typeof saved.message !== "string")
    )
      return null;
    return { schemaVersion: 1, command, status, message: saved.message };
  } catch {
    return null;
  }
}

// New actions must wait for an outstanding sibling save. Exact retries are
// permitted when upgrading a tab that already has both legacy records.
export function hasUnresolvedCommand(raw: string | null) {
  if (raw === null) return false;
  try {
    const saved = JSON.parse(raw);
    return saved.schemaVersion === undefined || saved.status === "unresolved";
  } catch {
    return false;
  }
}
