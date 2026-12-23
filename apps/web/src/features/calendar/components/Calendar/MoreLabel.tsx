import type { EventInput } from "@fullcalendar/core";
import { useLayoutEffect, useRef } from "react";

// moreLinkContent supplies a count but no date. Read it from the owning cell
// and keep the native link's tooltip in sync with its visible text.
export function MoreLabel({
  num,
  overflow,
}: {
  num: number;
  overflow: ReadonlyMap<string, EventInput[]>;
}) {
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = label.current;
    const link = element?.closest<HTMLElement>(".fc-more-link");
    const date = link?.closest<HTMLElement>("[data-date]")?.dataset["date"];
    if (!element || !link) return;
    const count = num + (date ? (overflow.get(date)?.length ?? 0) : 0);
    const text = `+${count} more`;
    if (element.textContent !== text) element.textContent = text;
    link.title = `Show ${count} more ${count === 1 ? "event" : "events"}`;
  });
  return <span ref={label} />;
}
