import type { operations } from "../../../shared/api/apiTypes.generated";

type TimerCommand =
  | operations["startFocus"]["requestBody"]["content"]["application/json"]
  | operations["changeFocus"]["requestBody"]["content"]["application/json"];

const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function isTimerCommand(
  path: string,
  method: string,
  body: unknown,
): body is TimerCommand {
  if (
    method !== "POST" ||
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  )
    return false;
  const input = body as Record<string, unknown>;
  if (path === "/focus") {
    const { kind, durationMinutes, taskId } = input;
    return (
      Object.keys(input).every((key) =>
        ["kind", "durationMinutes", "taskId"].includes(key),
      ) &&
      (kind === "focus" || kind === "short_break" || kind === "long_break") &&
      (durationMinutes === undefined ||
        (typeof durationMinutes === "number" &&
          Number.isInteger(durationMinutes) &&
          durationMinutes >= 1 &&
          durationMinutes <= 180)) &&
      (taskId === undefined ||
        taskId === null ||
        (kind === "focus" && typeof taskId === "string" && uuid.test(taskId)))
    );
  }
  const parts = path.split("/");
  return (
    parts.length === 4 &&
    parts[0] === "" &&
    parts[1] === "focus" &&
    uuid.test(parts[2] ?? "") &&
    ["pause", "resume", "end"].includes(parts[3] ?? "") &&
    Object.keys(input).length === 1 &&
    typeof input["expectedRevision"] === "number" &&
    Number.isSafeInteger(input["expectedRevision"]) &&
    input["expectedRevision"] >= 1
  );
}
