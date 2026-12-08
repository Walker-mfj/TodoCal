import type { components } from "../../../../shared/api/apiTypes.generated";

export const subscriptionPath = "/notifications/subscriptions";
type Enrollment = components["schemas"]["PushSubscriptionInput"];
export type DeviceChange = Enrollment | Record<string, never>;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const revokePath =
  /^\/notifications\/subscriptions\/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function isDeviceChange(
  path: string,
  method: string,
  body: unknown,
): body is DeviceChange {
  if (!isObject(body)) return false;
  if (method === "DELETE")
    return revokePath.test(path) && Object.keys(body).length === 0;
  if (method !== "POST" || path !== subscriptionPath) return false;
  return (
    Object.keys(body).every((key) =>
      ["endpoint", "keys", "deviceName"].includes(key),
    ) &&
    typeof body["endpoint"] === "string" &&
    body["endpoint"].startsWith("https://") &&
    (body["deviceName"] === undefined ||
      typeof body["deviceName"] === "string") &&
    isObject(body["keys"]) &&
    Object.keys(body["keys"]).every(
      (key) => key === "auth" || key === "p256dh",
    ) &&
    typeof body["keys"]["auth"] === "string" &&
    body["keys"]["auth"].length > 0 &&
    typeof body["keys"]["p256dh"] === "string" &&
    body["keys"]["p256dh"].length > 0
  );
}
