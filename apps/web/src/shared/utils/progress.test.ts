import { it, expect } from "vitest";
import { completionRatio, progressLevel } from "./progress";

it("classifies progress without treating no-plan as failure", () => {
  expect([null, 0, 20, 50, 80, 100].map(progressLevel)).toEqual([
    "empty",
    "zero",
    "starting",
    "building",
    "strong",
    "complete",
  ]);
});

it("uses exact counts at color thresholds and reserves full completion for all tasks", () => {
  expect(
    progressLevel(
      completionRatio({ planned: 2000, completed: 999, percentage: 50 }),
    ),
  ).toBe("starting");
  expect(
    progressLevel(
      completionRatio({ planned: 10000, completed: 7999, percentage: 80 }),
    ),
  ).toBe("building");
  expect(
    progressLevel(
      completionRatio({ planned: 10000, completed: 9999, percentage: 99.9 }),
    ),
  ).toBe("strong");
  expect(
    completionRatio({ planned: 2, completed: 2, percentage: null }),
  ).toBeNull();
});
