import { expect, it } from "vitest";
import { canonicalTimezone } from "./timezone";

it.each([
  ["Asia/Saigon", "Asia/Ho_Chi_Minh"],
  ["Asia/Calcutta", "Asia/Kolkata"],
  ["Europe/Kiev", "Europe/Kyiv"],
  ["US/Eastern", "America/New_York"],
  ["UTC", "UTC"],
  ["Asia/Tokyo", "Asia/Tokyo"],
  ["Unknown/Zone", "Unknown/Zone"],
  ["constructor", "constructor"],
])("canonicalizes %s to %s", (input, expected) => {
  expect(canonicalTimezone(input)).toBe(expected);
});

it.each([
  "Asia/Kuala_Lumpur",
  "Europe/Amsterdam",
  "Europe/Stockholm",
  "Europe/Copenhagen",
  "Atlantic/Reykjavik",
])("preserves the country identity of %s", (zone) => {
  expect(canonicalTimezone(zone)).toBe(zone);
});
