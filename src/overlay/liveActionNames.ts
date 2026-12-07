// The names of the built-in actions in the meeting window. There the buttons need to say what
// they do ("Recap so far", "Shorten the answer"), so a built-in whose name is still its default
// gets a longer, meeting-window name. A name the user typed, and a custom action, show as typed.

import type { TFunction } from "i18next";
import type { ActionConfig } from "../lib/types";
import { BUILT_IN_ACTION_NAMES, actionDisplayName, pastActionName } from "../lib/actionNames";

const LIVE_NAMED = new Set(Object.keys(BUILT_IN_ACTION_NAMES));

/** Whether this action keeps the built-in's default name (so the meeting-window name applies). */
function isDefaultBuiltIn(action: Pick<ActionConfig, "mode" | "name" | "isBuiltIn">): boolean {
  return action.isBuiltIn && BUILT_IN_ACTION_NAMES[action.mode] === action.name;
}

/** The name of an action button in the meeting window. */
export function liveActionName(action: Pick<ActionConfig, "mode" | "name" | "isBuiltIn">, t: TFunction): string {
  return isDefaultBuiltIn(action) ? t(`overlay:modeButtons.label.${action.mode}`) : actionDisplayName(action, t);
}

/** The name over an answer and on its tab: the meeting-window name for a built-in mode, else as before. */
export function liveAnswerName(actions: Record<string, ActionConfig>, mode: string, t: TFunction): string {
  const cfg = actions[mode];
  if (LIVE_NAMED.has(mode) && (!cfg || isDefaultBuiltIn(cfg))) return t(`overlay:modeButtons.label.${mode}`);
  return pastActionName(actions, mode, t);
}
