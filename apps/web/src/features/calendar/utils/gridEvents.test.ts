import type { EventInput } from "@fullcalendar/core";
import { expect, it } from "vitest";
import { gridEvents } from "./gridEvents";

const date = "2026-12-23";
function rows(start: string): EventInput[] {
  return ["Zulu", "Alpha", "Alpha", "Beta", "Alpha", "Charlie"].map(
    (title, index) => ({
      id: start + "-" + index,
      start,
      title,
      allDay: true,
    }),
  );
}

it("keeps one real extra row and preserves FullCalendar's stable ordering on title ties", () => {
  const input = rows(date);
  const original = input.slice();
  const result = gridEvents(input, 2);
  expect(input).toEqual(original);
  expect(result.events).toEqual([input[1], input[2], input[4]]);
  expect(result.overflow.get(date)).toEqual([input[3], input[5], input[0]]);
});

it("limits dates independently and leaves timed and cross-midnight segments untouched", () => {
  const next = "2026-12-24";
  const timed: EventInput = {
    id: "timed",
    start: date + "T23:00:00",
    end: next + "T01:00:00",
    allDay: false,
  };
  const events = [...rows(date), timed, ...rows(next)];
  const result = gridEvents(events, 3);
  expect(result.events).toContain(timed);
  expect(result.events).toHaveLength(9);
  expect(result.overflow.get(date)).toHaveLength(2);
  expect(result.overflow.get(next)).toHaveLength(2);
  expect(
    new Set([...result.events, ...Array.from(result.overflow.values()).flat()]),
  ).toEqual(new Set(events));
});

it("keeps the full input when all events fit, month height is unknown or a day spans columns", () => {
  const input = rows(date);
  expect(gridEvents(input, 5).events).toBe(input);
  expect(gridEvents(input, null).events).toBe(input);
  const spanning = [...input, { allDay: true, start: date, end: "2026-12-25" }];
  expect(gridEvents(spanning, 3).events).toBe(spanning);
});

it("promotes the next hidden event when the first one is removed", () => {
  const input = rows(date);
  const result = gridEvents(
    input.filter((e) => e !== input[1]),
    3,
  );
  expect(result.events.map((event) => event.title)).toContain("Charlie");
  expect(result.overflow.get(date)).toEqual([input[0]]);
});
