import { liveInterviewScenario } from './liveInterview';
import { italianDemoScenarios } from './liveItalian';
import { liveLectureScenario } from './liveLecture';
import { pastMeetingScenario } from './pastMeeting';
import { settingsScenario } from './settings';
import { ragContextScenario } from './ragContext';
import type { DemoScenario } from './types';

export const demoScenarios: DemoScenario[] = [
  liveInterviewScenario,
  liveLectureScenario,
  pastMeetingScenario,
  settingsScenario,
  ragContextScenario,
];

// The scenarios written in another language than English. Such a language shows only its own, so
// the whole demo is in it; every other language shows the English ones.
const scenariosByLanguage: Record<string, DemoScenario[]> = {
  it: italianDemoScenarios,
};

/** The scenarios to offer when the app is in `language`. */
export function demoScenariosFor(language: string): DemoScenario[] {
  return scenariosByLanguage[language] ?? demoScenarios;
}

export type { DemoScenario } from './types';
