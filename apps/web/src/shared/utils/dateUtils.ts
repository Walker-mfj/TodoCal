import { DateTime } from "luxon";
import { browserCompatibleTimezone } from "./timezone";
export function today(zone: string) {
  return DateTime.now().setZone(browserCompatibleTimezone(zone)).toISODate()!;
}

export function dateLabel(date: string, format = "MMM d, yyyy") {
  return DateTime.fromISO(date, { zone: "UTC" }).toFormat(format);
}
