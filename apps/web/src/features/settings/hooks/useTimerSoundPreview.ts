"use client";
import { useEffect, useRef, useState } from "react";
import type { Settings } from "../../../shared/api/domainTypes";
import { playTimerSound } from "../../focus";

type SoundSettings = Pick<Settings, "sound" | "timerSound" | "soundVolume">;

export function useTimerSoundPreview({
  sound,
  timerSound,
  soundVolume,
}: SoundSettings) {
  const context = useRef<AudioContext | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const [playing, setPlaying] = useState<Pick<
    Settings,
    "timerSound" | "soundVolume"
  > | null>(null);
  const [previewError, setPreviewError] = useState("");

  if (
    playing &&
    (!sound ||
      playing.timerSound !== timerSound ||
      playing.soundVolume !== soundVolume)
  )
    setPlaying(null);

  // Changes invalidate both an outstanding resume() and an audible preview.
  useEffect(
    () => () => {
      cancel.current?.();
      cancel.current = null;
    },
    [sound, timerSound, soundVolume],
  );
  useEffect(
    () => () => {
      context.current?.close().catch(() => {});
      context.current = null;
    },
    [],
  );

  async function togglePreview() {
    cancel.current?.();
    cancel.current = null;
    if (playing || !sound) {
      setPlaying(null);
      return;
    }
    setPreviewError("");
    const request = new AbortController();
    cancel.current = () => request.abort();
    try {
      const audio = (context.current ??= new AudioContext());
      await audio.resume();
      if (request.signal.aborted) return;
      const stop = playTimerSound(audio, timerSound, soundVolume ?? 75);
      setPlaying({ timerSound, soundVolume });
      const timeout = setTimeout(() => {
        cancel.current = null;
        setPlaying(null);
      }, 4800);
      cancel.current = () => {
        clearTimeout(timeout);
        stop();
      };
    } catch {
      if (request.signal.aborted) return;
      cancel.current = null;
      setPreviewError(
        "Sound preview is unavailable in this browser. Please try again.",
      );
    }
  }

  return { playing: !!playing, togglePreview, previewError };
}
