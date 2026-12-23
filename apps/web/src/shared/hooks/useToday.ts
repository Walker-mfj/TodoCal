"use client";
import { useEffect, useState } from "react";
import { today } from "../utils/dateUtils";
import { subscribeToFocusAndVisibility } from "@digitalhome/utils/focusAndVisibility";

export function useToday(zone: string) {
  const [date, setDate] = useState(() => today(zone));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      // Equal dates bail out of React rendering; only rollover changes state.
      setDate(today(zone));
      timer = setTimeout(refresh, 60_000 - (Date.now() % 60_000));
    };
    refresh();
    const unsubscribe = subscribeToFocusAndVisibility(refresh);
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [zone]);
  return date;
}
