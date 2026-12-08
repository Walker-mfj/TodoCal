import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { initialCalendarScrollTime } from "./initialScrollTime";
describe("initialCalendarScrollTime", () => {
  it.each([
    ["00:30", 8, 0],
    ["06:45", 8, 5.75],
    ["10:45", 10, 7],
    ["15:45", 8, 8.75],
    ["19:30", 3, 18.5],
    ["22:40", 13 + 50 / 60, 10 + 10 / 60],
    ["12:00", 25, 0],
  ])("positions %s with %s visible hours", (time, height, expected) => {
    const now = DateTime.fromISO(`2026-12-08T${time}`, { zone: "Asia/Tokyo" });
    expect(
      initialCalendarScrollTime("Asia/Tokyo", height * 3600, now),
    ).toBeCloseTo(expected * 3600);
  });
  it("uses account wall-clock time across daylight saving", () => {
    const now = DateTime.fromISO("2026-03-08T10:30:00Z");
    expect(initialCalendarScrollTime("America/Los_Angeles", 28800, now)).toBe(
      9000,
    );
    expect(initialCalendarScrollTime("Asia/Tokyo", 28800, now)).toBe(57600);
  });
});
