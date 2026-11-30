import aliases from "./timezoneAliases.json";

export function canonicalTimezone(zone: string): string {
  return Object.hasOwn(aliases, zone)
    ? (aliases as Record<string, string>)[zone]
    : zone;
}

export function timezoneSearchText(zone: string): string {
  return [
    zone,
    ...Object.entries(aliases)
      .filter(([, target]) => target === zone)
      .map(([alias]) => alias),
  ].join(" ");
}
