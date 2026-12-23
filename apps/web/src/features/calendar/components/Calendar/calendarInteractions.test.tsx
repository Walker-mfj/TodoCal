import { requiredAt } from "../../../../../../../tests/web/requiredAt";
import { render } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import Calendar from "./index";
import type { CalendarOptions } from "@fullcalendar/core";
const capture = vi.hoisted(() => ({ props: {} as CalendarOptions }));
vi.mock("@fullcalendar/react", () => ({
  default: (props: CalendarOptions) => {
    capture.props = props;
    return null;
  },
}));
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
function calendar(overrides: Record<string, unknown> = {}) {
  const onCreate = vi.fn(),
    onSchedule = vi.fn(),
    onScheduleError = vi.fn();
  const props = {
    days: [],
    groups: [],
    today: "2030-03-10",
    timezone: "Asia/Tokyo",
    onRange: vi.fn(),
    onTask: vi.fn(),
    onCreate,
    disabled: false,
    onSchedule,
    onScheduleError,
    focus: {} as any,
    defaultFocusMinutes: 25,
    onOpenFocus: vi.fn(),
    ...overrides,
  };
  const view = render(<Calendar {...props} />);
  return {
    onCreate,
    onSchedule,
    onScheduleError,
    setTimezone: (timezone: string) =>
      view.rerender(<Calendar {...props} timezone={timezone} />),
  };
}
it("keeps fifteen-minute snapping and wall-clock slots across the DST date", () => {
  const { onCreate } = calendar();
  expect(capture.props.snapDuration).toBe("00:15:00");
  expect(capture.props.timeZone).toBe("UTC");
  (capture.props.dateClick as Function)({
    jsEvent: new MouseEvent("mouseup"),
    dateStr: "2030-03-10T01:45:00Z",
    allDay: false,
  });
  expect(onCreate).toHaveBeenCalledWith({
    scheduledDate: "2030-03-10",
    startTime: "01:45",
    endTime: "02:15",
  });
});
it("reverts a persisted drag before sending the authoritative schedule", () => {
  const { onSchedule } = calendar();
  const task = {
    id: "task",
    revision: 7,
    startTime: "09:00",
    endTime: "10:00",
  };
  const revert = vi.fn();
  (capture.props.eventDrop as Function)({
    oldEvent: { extendedProps: { task } },
    event: {
      startStr: "2030-03-11T10:15:00Z",
      endStr: "2030-03-11T11:15:00Z",
      allDay: false,
    },
    view: { type: "timeGridWeek" },
    revert,
  });
  expect(revert).toHaveBeenCalledOnce();
  expect(onSchedule).toHaveBeenCalledWith(task, {
    scheduledDate: "2030-03-11",
    startTime: "10:15",
    endTime: "11:15",
    scheduledStartAt: "2030-03-11T01:15:00.000Z",
    scheduledEndAt: "2030-03-11T02:15:00.000Z",
  });
  expect(requiredAt(revert.mock.invocationCallOrder, 0)).toBeLessThan(
    requiredAt(onSchedule.mock.invocationCallOrder, 0),
  );
});
it("resizes previews through the draft callback without persisting them", () => {
  const { onCreate, onSchedule } = calendar({
    draftPreview: {
      draft: {
        title: "Unsaved",
        scheduledDate: "2030-03-10",
        startTime: "09:00",
        endTime: "10:00",
      },
    },
  });
  const revert = vi.fn();
  (capture.props.eventResize as Function)({
    oldEvent: { extendedProps: { draft: true } },
    event: {
      startStr: "2030-03-10T09:00:00Z",
      endStr: "2030-03-10T10:15:00Z",
      allDay: false,
    },
    revert,
  });
  expect(revert).toHaveBeenCalledOnce();
  expect(onCreate).toHaveBeenCalledWith({
    scheduledDate: "2030-03-10",
    startTime: "09:00",
    endTime: "10:15",
  });
  expect(onSchedule).not.toHaveBeenCalled();
});

it("uses the account wall clock for the current-time indicator", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date("2030-03-10T20:00:00Z"));
    const { setTimezone } = calendar();
    const now = capture.props.now;
    if (typeof now !== "function") throw Error("Expected a calendar clock");
    const readTime: () => unknown = now;
    expect(capture.props.nowIndicator).toBe(true);
    expect(readTime()).toBe("2030-03-11T05:00:00Z");
    setTimezone("America/New_York");
    expect(readTime()).toBe("2030-03-10T16:00:00Z");
  } finally {
    vi.useRealTimers();
  }
});

it.each(["eventDrop", "eventResize"] as const)(
  "reverts %s for historical clocks in another timezone without sending a schedule",
  (handler) => {
    const { onSchedule, onScheduleError } = calendar({
      timezone: "Asia/Ho_Chi_Minh",
    });
    const revert = vi.fn();
    (capture.props[handler] as Function)({
      oldEvent: {
        extendedProps: {
          historical: true,
          zone: "Asia/Tokyo",
          task: { id: "historical" },
        },
      },
      event: {
        startStr: "2030-03-10T09:00:00Z",
        endStr: "2030-03-10T10:30:00Z",
        allDay: false,
      },
      view: { type: "timeGridWeek" },
      revert,
    });
    expect(revert).toHaveBeenCalledOnce();
    expect(onSchedule).not.toHaveBeenCalled();
    expect(onScheduleError).not.toHaveBeenCalled();
  },
);

it.each([15, 30, 45, 60])(
  "keeps the selected time range visible while dragging a %i-minute selection",
  (minutes) => {
    calendar();
    const start = new Date("2030-03-10T10:00:00Z");
    const end = new Date(+start + minutes * 60000);
    const timeText = `10:00 - ${end.toISOString().slice(11, 16)}`;
    const { container } = render(
      (capture.props.eventContent as Function)({
        event: { title: "", start, end, allDay: false, extendedProps: {} },
        isMirror: true,
        timeText,
        view: { type: "timeGridWeek" },
      }),
    );
    expect(container.textContent).toBe(timeText);
    expect(container.querySelector(".event-title")).toBeNull();
  },
);
