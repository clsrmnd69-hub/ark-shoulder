// Hook: the short screen memory of "Read the screen" (preview, off by default). It runs only while
// the toggle is on, the answer model reads pictures and a meeting is running; it stops and forgets
// everything when any of those ends or the meeting view goes away. With the toggle off it does nothing.

import { useEffect } from "react";
import { screenReadingWorks, startScreenMemory, stopScreenMemory } from "../lib/screenReading";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";

export function useScreenMemory() {
  const wanted = useConfigStore((s) => s.screenReading && screenReadingWorks(s.llmProvider));
  const meetingId = useMeetingStore((s) => s.activeMeeting?.id ?? "");
  useEffect(() => {
    if (!wanted || !meetingId) return;
    startScreenMemory();
    return stopScreenMemory;
  }, [wanted, meetingId]);
}
