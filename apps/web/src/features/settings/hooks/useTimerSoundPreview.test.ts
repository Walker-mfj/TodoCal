import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { playTimerSound } from "../../focus";
import { useTimerSoundPreview } from "./useTimerSoundPreview";

vi.mock("../../focus", () => ({ playTimerSound: vi.fn() }));

const sound: Parameters<typeof useTimerSoundPreview>[0] = {
  sound: true,
  timerSound: "classic",
  soundVolume: 75,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it.each(["change volume", "unmount"] as const)(
  "cancels pending playback on %s even if resume finishes later",
  async (action) => {
    const pending = Promise.withResolvers<void>();
    const close = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      "AudioContext",
      class {
        resume = () => pending.promise;
        close = close;
      },
    );
    const view = renderHook(useTimerSoundPreview, { initialProps: sound });
    const playback = view.result.current.togglePreview();
    if (action === "unmount") view.unmount();
    else view.rerender({ ...sound, soundVolume: 60 });
    pending.resolve();
    await playback;
    expect(playTimerSound).not.toHaveBeenCalled();
    if (action === "change volume") view.unmount();
    expect(close).toHaveBeenCalledOnce();
  },
);

it("clears the active preview and timer when muted", async () => {
  vi.useFakeTimers();
  const stop = vi.fn();
  vi.mocked(playTimerSound).mockReturnValue(stop);
  vi.stubGlobal(
    "AudioContext",
    class {
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
    },
  );
  const view = renderHook(useTimerSoundPreview, { initialProps: sound });
  await act(() => view.result.current.togglePreview());
  expect(view.result.current.playing).toBe(true);
  view.rerender({ ...sound, sound: false });
  expect(stop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  expect(view.result.current.playing).toBe(false);
  view.unmount();
});
