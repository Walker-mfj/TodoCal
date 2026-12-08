import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "../../../shared/utils/timezone";

/** Return account-local seconds at the top of the visible time grid. */
export function initialCalendarScrollTime(
  timezone: string,
  visibleSeconds: number,
  now: DateTime = DateTime.now(),
): number {
  const local = now.setZone(browserCompatibleTimezone(timezone));
  const seconds = local.hour * 3600 + local.minute * 60 + local.second;
  const target =
    local.hour >= 7 && local.hour < 19
      ? Math.max(7 * 3600, seconds + 3600 - visibleSeconds)
      : seconds - 3600;
  return Math.max(0, Math.min(target, 24 * 3600 - visibleSeconds));
}
