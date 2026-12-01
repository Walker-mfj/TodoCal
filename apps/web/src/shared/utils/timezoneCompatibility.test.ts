import { afterEach, expect, it, vi } from "vitest";
import { Settings } from "luxon";
import { browserCompatibleTimezone } from "./timezone";
import { today } from "./dateUtils";
import { localScheduleEndpoint, taskSchedule } from "./taskSchedule";
import type { Task } from "../api/domainTypes";

const originalFormat = Intl.DateTimeFormat;
const originalNow = Settings.now;
afterEach(() => {
  vi.restoreAllMocks();
  Settings.now = originalNow;
  Settings.resetCaches();
});
function rejectZones(...zones: string[]) {
  Settings.resetCaches();
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
    function (locales, options) {
      if (options?.timeZone && zones.includes(options.timeZone))
        throw new RangeError("Unsupported timezone");
      return new originalFormat(locales, options);
    },
  );
}
it("uses a supported legacy spelling without changing the stored timezone", () => {
  rejectZones("Europe/Kyiv");
  expect(browserCompatibleTimezone("Europe/Kyiv")).toBe("Europe/Kiev");
  expect(browserCompatibleTimezone("Europe/Kiev")).toBe("Europe/Kiev");
});
it("keeps calendar day and schedule arithmetic valid on a legacy browser", () => {
  rejectZones("Europe/Kyiv");
  Settings.now = () => Date.parse("2026-07-01T22:30:00Z");
  expect(today("Europe/Kyiv")).toBe("2026-07-02");
  expect(
    localScheduleEndpoint("2026-07-02", "01:30", "Europe/Kyiv")
      ?.toUTC()
      .toISO(),
  ).toBe("2026-07-01T22:30:00.000Z");
  expect(
    taskSchedule(
      {
        scheduledStartAt: "2026-07-01T22:30:00Z",
        scheduledEndAt: "2026-07-01T23:30:00Z",
      } as Task,
      "Europe/Kyiv",
    ),
  ).toMatchObject({
    scheduledDate: "2026-07-02",
    startTime: "01:30",
    endTime: "02:30",
  });
});
it("does not guess another country or silently fall back to UTC", () => {
  rejectZones("Asia/Kuala_Lumpur");
  expect(() => browserCompatibleTimezone("Asia/Kuala_Lumpur")).toThrow(
    RangeError,
  );
  expect(() => browserCompatibleTimezone("Missing/Zone")).toThrow(RangeError);
});
