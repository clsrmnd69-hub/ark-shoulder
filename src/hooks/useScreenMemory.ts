// Hook: the short screen memory of "Read the screen" (preview, off by default). It runs only while
// the toggle is on, the answer model reads pictures and a meeting is running; it stops and forgets
// everything when any of those ends or the meeting view goes away. With the toggle off it does nothing.
//
// With "Follow the pointer" on as well, the same effect starts the pointer tracker and the faster
// memory together, and ends them together: the two cannot be out of step.

import { useEffect } from "react";
import { pointerSenseOn, startPointerSense, stopPointerSense } from "../lib/pointerSense";
import { screenReadingWorks, startScreenMemory, stopScreenMemory } from "../lib/screenReading";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";

export function useScreenMemory() {
  const wanted = useConfigStore((s) => s.screenReading && screenReadingWorks(s.llmProvider));
  const pointer = useConfigStore((s) => pointerSenseOn(s));
  const meetingId = useMeetingStore((s) => s.activeMeeting?.id ?? "");
  useEffect(() => {
    if (!wanted || !meetingId) return;
    if (!pointer) {
      startScreenMemory();
      return stopScreenMemory;
    }
    startPointerSense();
    startScreenMemory({ pointer: true });
    return () => {
      stopScreenMemory();
      stopPointerSense();
    };
  }, [wanted, meetingId, pointer]);
}
