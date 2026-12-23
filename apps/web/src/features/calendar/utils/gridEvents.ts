import type { EventInput } from "@fullcalendar/core";

export const visibleRows = 3;

// FullCalendar measures even the rows hidden by dayMaxEvents. One extra
// real event keeps its native more link, keyboard handling and popover.
export function gridEvents(events: EventInput[], limit: number | null) {
  const byDate = new Map<string, EventInput[]>();
  const overflow = new Map<string, EventInput[]>();
  if (limit === null) return { events, overflow };
  for (const event of events) {
    if (!event.allDay) continue;
    // A spanning entry affects the available rows in adjacent columns.
    if (typeof event.start !== "string" || event.end)
      return { events, overflow };
    const rows = byDate.get(event.start);
    if (rows) rows.push(event);
    else byDate.set(event.start, [event]);
  }
  const hidden = new Set<EventInput>();
  for (const [date, rows] of byDate) {
    if (rows.length <= limit + 1) continue;
    // Single-day untimed cards tie on start, duration and allDay. Match
    // FullCalendar's final title comparison and stable input order on ties.
    rows.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? ""));
    const extra = rows.slice(limit + 1);
    overflow.set(date, extra);
    for (const event of extra) hidden.add(event);
  }
  return {
    events: hidden.size ? events.filter((event) => !hidden.has(event)) : events,
    overflow,
  };
}
