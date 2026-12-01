import aliases from "./timezoneAliases.json";

export function canonicalTimezone(zone: string): string {
  return Object.hasOwn(aliases, zone)
    ? (aliases as Record<string, string>)[zone]
    : zone;
}

const aliasesByZone = new Map<string, string[]>();
for (const [alias, zone] of Object.entries(aliases)) {
  aliasesByZone.set(zone, [...(aliasesByZone.get(zone) ?? []), alias]);
}

export function timezoneSearchText(zone: string): string {
  const canonical = canonicalTimezone(zone);
  return [zone, canonical, ...(aliasesByZone.get(canonical) ?? [])].join(" ");
}

// Keep the server's geographic identifier in state and requests. Only date/time
// calculations use this spelling supported by the current browser's ICU data.
const browserZones = new WeakMap<
  typeof Intl.DateTimeFormat,
  Map<string, string>
>();
export function browserCompatibleTimezone(zone: string): string {
  let cache = browserZones.get(Intl.DateTimeFormat);
  if (!cache) {
    cache = new Map();
    browserZones.set(Intl.DateTimeFormat, cache);
  }
  const cached = cache.get(zone);
  if (cached) return cached;
  const canonical = canonicalTimezone(zone);
  const candidates = new Set([
    zone,
    canonical,
    ...(aliasesByZone.get(canonical) ?? []),
  ]);
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      new Intl.DateTimeFormat("en", { timeZone: candidate });
      cache.set(zone, candidate);
      return candidate;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  throw new RangeError(`This browser does not support timezone ${zone}`);
}

// Optional display calculations must not take down the surrounding workspace.
export function supportedBrowserTimezone(zone: string): string | null {
  try {
    return browserCompatibleTimezone(zone);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return null;
  }
}
