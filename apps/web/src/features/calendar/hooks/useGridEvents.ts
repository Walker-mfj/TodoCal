import type { EventInput } from "@fullcalendar/core";
import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { gridEvents, visibleRows } from "../utils/gridEvents";

export function useGridEvents(
  events: EventInput[],
  containerRef: RefObject<HTMLDivElement | null>,
) {
  const [monthStart, setMonthStart] = useState<string | null>(null);
  // Keep the week subset until the first month measurement, otherwise the
  // switch briefly mounts every untimed task in the range.
  const [monthLimit, setMonthLimit] = useState<number | null>(visibleRows);
  useLayoutEffect(() => {
    if (!monthStart) return;
    // FullCalendar sizes the six weeks after mounting. Use the largest
    // row as an upper bound, including padding and the date heading.
    const rows = Array.from(
      containerRef.current?.querySelectorAll<HTMLElement>(
        ".fc-daygrid-body tr",
      ) ?? [],
    );
    const measure = () => {
      const height = Math.max(0, ...rows.map((row) => row.offsetHeight));
      // The smallest month card in Calendar/index.module.css is 17px.
      setMonthLimit(height ? Math.ceil(height / 17) : null);
    };
    const observer = new ResizeObserver(measure);
    rows.forEach((row) => observer.observe(row));
    measure();
    return () => observer.disconnect();
  }, [monthStart, containerRef]);

  const [openDates, setOpenDates] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const limit = monthStart ? monthLimit : visibleRows;
  const grid = useMemo(() => gridEvents(events, limit), [events, limit]);
  const displayed = useMemo(() => {
    if (!openDates.size) return grid;
    const overflow = new Map(grid.overflow);
    const events = [...grid.events];
    for (const date of openDates) {
      const extra = overflow.get(date);
      if (extra) events.push(...extra);
      overflow.delete(date);
    }
    return { events, overflow };
  }, [grid, openDates]);

  function open(date: string) {
    if (!displayed.overflow.has(date)) return;
    // FullCalendar builds the popover immediately after moreLinkClick returns.
    // Supply the entire date first so it opens with the complete set of cards.
    flushSync(() => setOpenDates((current) => new Set(current).add(date)));
  }
  function close(date: string) {
    setOpenDates((current) => {
      if (!current.has(date)) return current;
      const next = new Set(current);
      next.delete(date);
      return next;
    });
  }
  return { ...displayed, open, close, setMonthStart };
}
