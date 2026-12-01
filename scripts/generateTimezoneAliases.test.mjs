import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { generateAliases, pinnedAliases } from "./generateTimezoneAliases.mjs";

test("preserves every country zone and resolves legacy names within its country", () => {
 const aliases = pinnedAliases();
 for (const line of readFileSync(new URL("./data/timezoneCountries.tab", import.meta.url), "utf8").split("\n")) {
  if (!line || line.startsWith("#")) continue;
  const zone = line.split(/\s+/)[2];
  assert.equal(aliases[zone], undefined, zone);
 }
 for (const [alias, zone] of Object.entries({"Asia/Saigon":"Asia/Ho_Chi_Minh", "Europe/Kiev":"Europe/Kyiv", "Pacific/Truk":"Pacific/Chuuk", "Pacific/Ponape":"Pacific/Pohnpei", "Iceland":"Atlantic/Reykjavik", "Atlantic/Jan_Mayen":"Arctic/Longyearbyen"})) assert.equal(aliases[alias], zone);
 for (const zone of Object.values(aliases)) assert.equal(aliases[zone], undefined, `unresolved ${zone}`);
});
test("rejects cycles and preserves a country name inside a link chain", () => {
 assert.throws(() => generateAliases("L B A\nL A B", "", ""), /Cyclic/);
 assert.deepEqual(generateAliases("L Foreign Local\nL Local Old", "AA +0000 Local", ""), {Old:"Local"});
});
