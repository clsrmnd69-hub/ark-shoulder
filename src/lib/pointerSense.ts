// "Follow the pointer" (preview, off by default): when whoever shares their screen rests the pointer
// on something while asking, the screen goes with the answer by itself, with a circle where the
// pointer stopped. It builds on "spoken requests" and "read the screen" and runs only with both.

import { screenReadingWorks } from "./screenReading";
import { useConfigStore } from "../stores/configStore";

type PointerSenseConfig = Pick<ReturnType<typeof useConfigStore.getState>, "pointerSense" | "screenReading" | "spokenRequests" | "llmProvider">;

/** Whether the pointer preview may run: its toggle, the two previews it builds on, and an answer model that reads pictures. */
export function pointerSenseOn(c: PointerSenseConfig = useConfigStore.getState()): boolean {
  return c.pointerSense === true && c.screenReading && c.spokenRequests && screenReadingWorks(c.llmProvider);
}
