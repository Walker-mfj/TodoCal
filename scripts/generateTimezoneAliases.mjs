// Generate both runtimes' alias maps from pinned public-domain IANA data.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
export function generateAliases(linkText, countryText, backzoneText) {
  const links = new Map();
  const countries = new Set();
  for (const line of linkText.split("\n")) {
    if (!line.startsWith("L ")) continue;
    const [, target, alias] = line.trim().split(/\s+/);
    if (!target || !alias || links.has(alias)) throw new Error(`Invalid link: ${line}`);
    links.set(alias, target);
  }
  for (const line of countryText.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    countries.add(line.trim().split(/\s+/)[2]);
  }
  const historical = new Map();
  for (const line of backzoneText.split("\n")) {
    const match = line.match(/^(?:#PACKRATLIST zone\.tab )?Link\s+(\S+)\s+(\S+)/);
    if (match) historical.set(match[2], match[1]);
  }
  // ECMA-402 6.5.1 note 1: this backzone link crosses NO/SJ. The only
  // zone.tab entry for SJ takes priority over backzone's Europe/Oslo.
  historical.set("Atlantic/Jan_Mayen", "Arctic/Longyearbyen");
  const result = {};
  for (const alias of [...links.keys()].sort()) {
    let target = alias;
    const seen = new Set();
    // zone.tab names retain geographic identity, even when built as Links.
    while (!countries.has(target) && links.has(target)) {
      if (seen.has(target)) throw new Error(`Cyclic timezone alias: ${alias}`);
      seen.add(target);
      target = historical.get(target) ?? links.get(target);
    }
    if (target === "Etc/UTC") target = "UTC";
    if (alias !== target) result[alias] = target;
  }
  return result;
}

export function pinnedAliases() {
  const read = (name) => readFileSync(resolve(root, "scripts/data", name), "utf8");
  return generateAliases(read("timezoneLinks.txt"), read("timezoneCountries.tab"), read("timezoneBackzone.txt"));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--check")) throw new Error("Usage: node scripts/generateTimezoneAliases.mjs [--check]");
  const content = JSON.stringify(pinnedAliases(), null, 2) + "\n";
  for (const relative of ["apps/api/internal/localdate/timezoneAliases.json", "apps/web/src/shared/utils/timezoneAliases.json"]) {
    const path = resolve(root, relative);
    if (args.includes("--check")) {
      if (readFileSync(path, "utf8") !== content) throw new Error(`Stale alias map: ${relative}`);
    } else writeFileSync(path, content);
  }
}
