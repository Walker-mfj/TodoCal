import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Calendar from "./index";
import { useToday } from "../../../../shared/hooks/useToday";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("moves today's highlight at midnight and keeps navigation on the selected week", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-16T14:59:59Z"));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  function ClockCalendar() {
    const date = useToday("Asia/Tokyo");
    return (
      <Calendar
        timezone="Asia/Tokyo"
        today={date}
        days={[]}
        groups={[]}
        onRange={vi.fn()}
        onTask={vi.fn()}
        onCreate={vi.fn()}
        filter={() => true}
        disabled={false}
        onSchedule={vi.fn()}
        onScheduleError={vi.fn()}
        focus={{} as any}
        defaultFocusMinutes={25}
        onOpenFocus={vi.fn()}
      />
    );
  }
  const { container, getByRole } = render(<ClockCalendar />);
  expect(
    container.querySelector(".fc-timegrid-col.fc-day-today"),
  ).toHaveAttribute("data-date", "2026-11-16");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });
  expect(
    container.querySelector(".fc-timegrid-col.fc-day-today"),
  ).toHaveAttribute("data-date", "2026-11-17");
  fireEvent.click(getByRole("button", { name: "Next" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(container.querySelector(".fc-timegrid-col.fc-day-today")).toBeNull();
  fireEvent.click(getByRole("button", { name: "Today" }));
  expect(
    container.querySelector(".fc-timegrid-col.fc-day-today"),
  ).toHaveAttribute("data-date", "2026-11-17");
});

it.each([false, true])(
  "refines automatic alignment but preserves manual scroll (manual: %s)",
  async (manual) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T18:00:00Z"));
    const observers: { targets: Element[]; notify: () => void }[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        targets: Element[] = [];
        constructor(public notify: () => void) {
          observers.push(this);
        }
        observe(target: Element) {
          this.targets.push(target);
        }
        disconnect() {}
      },
    );
    const { container } = render(
      <Calendar
        timezone="UTC"
        today="2026-12-09"
        days={[]}
        groups={[]}
        onRange={vi.fn()}
        onTask={vi.fn()}
        onCreate={vi.fn()}
        filter={() => true}
        disabled={false}
        onSchedule={vi.fn()}
        onScheduleError={vi.fn()}
        focus={{} as any}
        defaultFocusMinutes={25}
        onOpenFocus={vi.fn()}
      />,
    );
    const slots = container.querySelector<HTMLElement>(".fc-timegrid-slots")!;
    const scroller = slots.closest<HTMLElement>(".fc-scroller")!;
    let height = 600;
    let gridHeight = 0;
    Object.defineProperty(slots, "offsetHeight", { get: () => gridHeight });
    Object.defineProperty(scroller, "clientHeight", { get: () => height });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    // The lazy calendar can mount before its time grid has a usable size.
    gridHeight = 2400;
    await act(async () => {
      observers.find((observer) => observer.targets.includes(slots))?.notify();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(scroller.scrollTop).toBe(1300);
    if (manual) scroller.scrollTop = 322;
    height = 650;
    await act(async () => {
      observers.find((observer) => observer.targets.includes(slots))!.notify();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(scroller.scrollTop).toBe(manual ? 322 : 1250);
  },
);
