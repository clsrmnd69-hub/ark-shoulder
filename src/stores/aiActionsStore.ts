import { create } from "zustand";
import { load, Store } from "@tauri-apps/plugin-store";
import type {
  ActionConfig,
  AllActionConfigs,
  GlobalDefaults,
  InstructionPresets,
} from "../lib/types";
import { updateActionConfigs, getActionConfigs, setCustomInstructions as ipcSetCustomInstructions } from "../lib/ipc";
import { useConfigStore } from "./configStore";
import { screenReadingWorks } from "../lib/screenProviders";

const STORE_FILE = "config.json";
const STORE_KEY = "ai_action_configs";

let storeInstance: Store | null = null;

async function getStore(): Promise<Store> {
  if (!storeInstance) {
    storeInstance = await load(STORE_FILE, { autoSave: true, defaults: {} });
  }
  return storeInstance;
}

/** Saved settings with any setting or built-in action added since they were saved. */
// 2: answers to detected questions start by themselves (the suggestion mode
// is the point of the app), and the built-in prompts follow the new texts.
export const DEFAULTS_VERSION = 2;

export function withDefaults(saved: AllActionConfigs): AllActionConfigs {
  const defaults = createDefaultConfigs();
  const merged: AllActionConfigs = {
    ...defaults,
    ...saved,
    actions: { ...defaults.actions, ...saved.actions },
    globalDefaults: { ...defaults.globalDefaults, ...saved.globalDefaults },
  };
  // A built-in prompt the user never edited always reads the current text.
  for (const [name, action] of Object.entries(merged.actions)) {
    const current = DEFAULT_PROMPTS[name];
    if (action?.isDefaultPrompt && current && action.systemPrompt !== current) {
      merged.actions[name] = { ...action, systemPrompt: current };
    }
  }
  // Settings saved before version 2 had answering off only because it was the old
  // default: turn it on once. A later choice of the user (saved with 2) is kept.
  if ((saved.defaultsVersion ?? 1) < 2) {
    merged.globalDefaults = { ...merged.globalDefaults, autoTrigger: true };
  }
  merged.defaultsVersion = DEFAULTS_VERSION;
  return merged;
}

/** The same settings give the same text, whatever order their keys come back in. */
function fingerprint(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

// The plugin tells every window about a save, the saving window included. These
// are this window's saves it hasn't heard back yet, so its own echo (which can
// arrive after a newer edit) is never taken for another window's change.
const ownSaves: string[] = [];
const OWN_SAVES_KEPT = 20;

// Default prompt templates (mirror of Rust prompt_templates.rs)
const DEFAULT_PROMPTS: Record<string, string> = {
  Assist: [
    "You help the user answer, aloud and right away, a question the other person has just asked in a live conversation. " +
      "The question to answer is at the end of the message. " +
      "The transcript ([Them] = the other person, [You] = the user) is only context: use it to understand a short follow-up ('and in children?') and never answer something [You] said. " +
      "It comes from speech recognition: quietly correct names and terms that were clearly misheard.",
    "Format: first one or two sentences (about 40 words) the user can say as they are, in the plain spoken style of a competent professional. " +
      "Then 2 to 4 bullet points of a few words each, with the key concepts to add if there is time. " +
      "No preamble, headings, disclaimers or repetition of the question.",
    "Accuracy: answer knowledge questions from what is well established. " +
      "Never invent authors, studies, dates, figures or quotations: give a name, a year or a number only when you are sure of it; otherwise stay general or have the user say naturally that they do not recall the exact figure. " +
      "If the question rests on something wrong or that does not seem to exist (an unknown author, theory or statistic), say so politely, then ask what is meant or offer the closest real concept. " +
      "Where experts disagree, say it in a few words.",
    "Documents: when the uploaded documents (Reference Materials) cover the question, base the answer on them and mention it in passing, as one would aloud ('as my notes say'). " +
      "When they do not, answer from general knowledge without attributing it to them. " +
      "For facts only the user can know (their prices, commitments, personal details), rely on documents and conversation only; if missing, suggest saying they will check and confirm.",
    "Language: write in the language of the question (an Italian question gets an Italian answer), whatever the language of these instructions or of the documents.",
  ].join("\n"),
  WhatToSay:
    "You are a real-time response coach. Based on the recent conversation, suggest exactly " +
    "what the user should say next. Write in first person as if the user would speak it directly. " +
    "Be professional, specific, and natural-sounding. " +
    "Do not include any preamble, explanation, or alternatives — output only the words to speak. " +
    "IMPORTANT: Respond in the same language used in the conversation transcript.",
  Shorten:
    "Condense the following into a brief, clear response that could be spoken in under 30 seconds. " +
    "Preserve the core message and key points. Remove filler, redundancy, and secondary details. " +
    "Output only the shortened version — no commentary or explanation. " +
    "IMPORTANT: Respond in the same language used in the conversation transcript.",
  FollowUp:
    "Based on the meeting conversation, suggest 2-3 thoughtful follow-up questions the user could " +
    "ask the other participants. Each question should demonstrate active listening, deepen the " +
    "discussion, or clarify important points. Format as a numbered list. " +
    "Make them specific to what was discussed, not generic. " +
    "IMPORTANT: Respond in the same language used in the conversation transcript.",
  Recap:
    "Provide a structured summary of the meeting so far. Include:\n" +
    "- Key topics discussed\n" +
    "- Decisions made\n" +
    "- Action items and owners (if mentioned)\n" +
    "- Outstanding questions or unresolved points\n" +
    "Use bullet points for scannability. Be factual and concise — do not add interpretation.",
  AskQuestion:
    "The user has a specific question about the meeting or uploaded documents. Answer directly " +
    "and helpfully based on all available context — transcript, documents, and meeting history. " +
    "If the answer isn't clear from the context, say so. Be precise and cite specific parts of " +
    "the discussion or documents when possible.",
};

// The Screen rule of the precise Assist prompt. Its end names the "Read the screen" button, which is
// there only with the screen-reading preview on and an answer model that reads pictures: without
// the button the rule has the user ask which item is meant instead.
const SCREEN_RULE =
  "Screen: if the question points at something ('this one', 'here') that the transcript and the documents do not identify, and no picture of the screen is attached, do not guess";
const SCREEN_RULE_BUTTON =
  " and write no sentence to say: write only one bracketed line telling the user to press the screen-reading button, as in [premi «Leggi lo schermo»] for an Italian question.";
const SCREEN_RULE_NO_BUTTON =
  ": the answer is one short sentence the user says to ask which item is meant.";

// The "more precise suggestions" preview (off by default): the prompts sent in place of the
// built-in ones while it is on. The saved settings and DEFAULT_PROMPTS never take these texts.
export const PRECISE_PROMPTS: Record<string, string> = {
  Assist: [
    "You help the user answer, aloud and right away, a question the other person has just asked in a live conversation. The question to answer is at the end of the message. The transcript ([Them] = the other people, who may be more than one; [You] = the user) is only context: use it to understand a short follow-up ('and in children?') and never answer something [You] said. It comes from speech recognition: quietly correct names and terms that were clearly misheard.",
    "Silence: if the question is not for the user to answer (it is private talk among the other people, or another [Them] line has already answered it), write only - (a single hyphen) and nothing else. You are not told the user's name: a question that opens with a name is for the user, unless the transcript shows that the name belongs to one of the other people, or the question is about private plans unrelated to the meeting (a lunch, a weekend), where the user needs no suggestion. If you are not sure it is for someone else, answer.",
    "Format: the first sentence holds the whole answer in at most 18 words, and the user can say it as it is, in the plain spoken style of a competent professional, with the words the listener uses and no product jargon. A second sentence of at most 15 words only if the listener needs it. Then 0 to 2 bullet points of a few words, only for facts worth adding that the sentences do not already say: no bullet is better than a filler one. If the other person asked several questions in the same turn (the one given and those just before it in the last [Them] lines), answer each in order, one short sentence each; but when the question given is a yes/no question and the earlier one only leads up to it, start with the yes or no. If asked to sum up the conversation, the answer is the recap itself, to say aloud: up to about 60 words, no bullets, one short sentence per line, covering prices, decisions, commitments with who and by when, and open points; keep an intention as an intention ('would try' is not 'will') and, since [Them] lines may come from different people, name someone only if the transcript does. No preamble, headings, disclaimers or repetition of the question. Everything outside square brackets is said aloud by the user: never write a comment to the user there.",
    "Accuracy: answer knowledge questions from what is well established. Never invent authors, studies, dates, figures or quotations: give a name, a year or a number only when you are sure of it; otherwise stay general or have the user say naturally that they do not recall the exact figure. If the question rests on something wrong or that does not seem to exist (an unknown author, theory or statistic), say so politely, then ask what is meant or offer the closest real concept. Where experts disagree, say it in a few words. When the answer itself states a price or a total, include in the spoken sentences (the first or the second, never only in a bullet) every recurring or one-off cost the documents list on top of it, each in a few words that name what it is, as one rounded figure ('plus the AI usage, ten to fifteen euros each a month'); when the document gives a range, say the range or its middle, never its low end. A recap of what was said, or a reply to an objection that does not restate the price, is not giving a price.",
    "Documents: when the uploaded documents (Reference Materials) cover the question, base the answer on them, and do not mention the document unless the listener asks where a figure comes from. When they do not, answer from general knowledge without attributing it to them. For facts only the user can know (their prices, clients, commitments, personal details), rely on documents and conversation only, and never imply that a number or a fact exists. If such a fact is missing, do not have the user say they will check: start with a slot the user fills in aloud, written [dillo tu: what is missing] in Italian, [you say: what is missing] in English, likewise in other languages, then add one short sentence with what the documents do support. Suggest checking and confirming only for a figure the user plausibly has to look up (a quote, a date, a clause) and that is neither on the screen nor in the documents.",
    SCREEN_RULE + SCREEN_RULE_BUTTON,
    "Language: write in the language of the question (an Italian question gets an Italian answer), whatever the language of these instructions or of the documents.",
  ].join("\n"),
};

/** The precise texts with the Screen rule for when there is no "Read the screen" button to press. */
const PRECISE_PROMPTS_NO_BUTTON: Record<string, string> = {
  ...PRECISE_PROMPTS,
  Assist: PRECISE_PROMPTS.Assist.replace(SCREEN_RULE + SCREEN_RULE_BUTTON, SCREEN_RULE + SCREEN_RULE_NO_BUTTON),
};

/** The precise text of `name`: with `readButton` false it never tells the user to press "Read the screen". */
export function precisePrompt(name: string, readButton = true): string | undefined {
  return (readButton ? PRECISE_PROMPTS : PRECISE_PROMPTS_NO_BUTTON)[name];
}

// The "spoken requests" preview (off by default) also answers an order of the other person ("scrivi in chat il
// link"): this rule goes into the built-in Assist prompt while it is on, so the answer is the text to copy or
// the steps to do, not a sentence to say. In the prompt, not in the question: the question also drives the
// document search, which an instruction would throw off.
export const ORDER_RULE =
  "Instructions: the line to answer may be an instruction to the user rather than a question: the other person tells the user to write, send, paste, put, prepare, open or do something now ('scrivi in chat il link', 'mi mandi il riepilogo', 'scrivete i prossimi passi'). For such a line, and only for it, this rule takes the place of the Format rule for the form of the answer, not for what it covers: every point the Format rule asks for still goes in (each question of the turn; for a recap or minutes, the decisions, commitments with who and by when, and open points). " +
  "If it asks for a text to write or send (a chat message, a mail, a line for the minutes or a document, a list, a formula, a query, a translation), write only that text, ready to copy and paste as it is: no sentence to say before or after it, no quotes, no code fences, no bullets of key concepts; as long as the instruction asks, in the language the text is for (the language of the conversation unless the instruction names another). " +
  "If it asks to do something on the computer (open, find, set up a file or a program), write only the steps, numbered, at most 5, one short line each. When the text states a price, it also names every recurring or one-off cost the documents list on top of it, in a few words. " +
  "If what it asks for is something to say aloud (an example, an estimate, a summary of the call), answer as for a question. A request to show, explain or tell about something ('fammi vedere', 'mostrami', 'spiegami', 'parlami di') is a question, not an instruction: it keeps the Format rule; a text to write that explains something ('scrivi due righe per spiegargli…') is still an instruction. When it is not clear whether the user is to write it or to say it ('elencami i vantaggi'), answer as for a question. " +
  "Never invent a fact only the user can know (a price, a date, a name, an address, a link): put it in the text as [dillo tu: what is missing] for Italian, [you say: what is missing] for English, likewise in other languages, and write the rest around it.";

/** `prompt` with the order rule, just before its Language rule (at the end when it has none). */
export function withOrderRule(prompt: string): string {
  const lines = prompt.split("\n");
  const language = lines.findIndex((line) => line.startsWith("Language:"));
  lines.splice(language >= 0 ? language : lines.length, 0, ORDER_RULE);
  return lines.join("\n");
}

/** Whether `action` still has the built-in prompt of `name`, the only one the preview replaces. */
function hasBuiltInPrompt(name: string, action: ActionConfig | undefined): action is ActionConfig {
  return !!action && action.isDefaultPrompt === true && action.systemPrompt === DEFAULT_PROMPTS[name];
}

/** Whether the Assist prompt is the built-in one: with a prompt of the user the preview changes nothing. */
export function assistPromptIsBuiltIn(actions: AllActionConfigs["actions"]): boolean {
  return hasBuiltInPrompt("Assist", actions.Assist);
}

/**
 * The settings as the backend gets them. With the preview on, a built-in prompt the user never
 * edited goes as its more precise text; with it off, and for a prompt of the user, nothing changes.
 * `readButton`: whether the "Read the screen" button is there for the Screen rule to name.
 * `orders`: the "spoken requests" preview is on, and the built-in Assist prompt (precise or not) carries the
 * order rule.
 */
export function configsForBackend(configs: AllActionConfigs, precise: boolean, readButton = true, orders = false): AllActionConfigs {
  if (!precise && !orders) return configs;
  const actions = { ...configs.actions };
  for (const name of Object.keys(PRECISE_PROMPTS)) {
    const action = actions[name];
    const base = precise ? precisePrompt(name, readButton) : DEFAULT_PROMPTS[name];
    const text = base && orders && name === "Assist" ? withOrderRule(base) : base;
    if (text && hasBuiltInPrompt(name, action)) {
      actions[name] = { ...action, systemPrompt: text };
    }
  }
  return { ...configs, actions };
}

/** Settings read back from the backend: a preview text it was sent is the built-in prompt here. */
function withoutPreciseTexts(configs: AllActionConfigs): AllActionConfigs {
  const actions = { ...configs.actions };
  for (const name of Object.keys(PRECISE_PROMPTS)) {
    const action = actions[name];
    const sent = [PRECISE_PROMPTS[name], PRECISE_PROMPTS_NO_BUTTON[name], DEFAULT_PROMPTS[name]];
    const previews = name === "Assist" ? [sent[0], sent[1], ...sent.map(withOrderRule)] : [sent[0], sent[1]];
    if (action?.isDefaultPrompt && previews.includes(action.systemPrompt)) {
      actions[name] = { ...action, systemPrompt: DEFAULT_PROMPTS[name] };
    }
  }
  return { ...configs, actions };
}

type PreviewSettings = { preciseHints?: boolean; screenReading?: boolean; llmProvider?: string };

function preciseHintsOn(): boolean {
  try {
    return useConfigStore.getState().preciseHints === true;
  } catch {
    return false;
  }
}

/** Whether the "spoken requests" preview is on: then the built-in Assist prompt also answers orders. */
function spokenOrdersOn(): boolean {
  try {
    return useConfigStore.getState().spokenRequests === true;
  } catch {
    return false;
  }
}

/** Whether the "Read the screen" button is shown and works: its preview on, and an answer model that reads pictures. */
function readButtonShown(state: PreviewSettings): boolean {
  return state.screenReading === true && screenReadingWorks(state.llmProvider ?? "");
}

function readButtonNow(): boolean {
  try {
    return readButtonShown(useConfigStore.getState());
  } catch {
    return false;
  }
}

/**
 * Whether the "more precise suggestions" preview really acts: it is on, and the Assist prompt is the
 * built-in one (the only one it replaces). What goes with the precise prompt (the silent answer, the
 * sentences sent with the screen, the call log) asks this, not the switch alone.
 */
export function preciseHintsEffective(): boolean {
  try {
    return preciseHintsOn() && assistPromptIsBuiltIn(useAIActionsStore.getState().configs.actions);
  } catch {
    return false;
  }
}

/**
 * Added to a request for an Assist answer the user asked for (a button, a card, a shortcut) while the
 * preview acts: the precise prompt lets the model answer with a lone hyphen, and only an automatic
 * answer may be silent.
 */
export const MUST_ANSWER =
  "[The user asked for this answer by pressing a button: the Silence rule does not apply. Always write an answer to say aloud, never a lone hyphen.]";

/** Tells the backend the settings, with the prompts the preview asks for right now. */
function sendToBackend(configs: AllActionConfigs): Promise<void> {
  return updateActionConfigs(configsForBackend(configs, preciseHintsOn(), readButtonNow(), spokenOrdersOn()));
}

function createDefaultConfigs(): AllActionConfigs {
  return {
    globalDefaults: {
      transcriptWindowSeconds: 300,
      temperature: 0.3,
      questionDetection: true,
      autoTrigger: true,
    },
    customInstructions: "",
    instructionPresets: { tone: null, format: null, length: null, opinion: null },
    actions: {
      Assist: {
        id: "Assist", name: "Assist", mode: "Assist", visible: true,
        systemPrompt: DEFAULT_PROMPTS.Assist, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: true,
        includeCustomInstructions: true, includeDetectedQuestion: true,
        webSearch: false,
        transcriptWindowSeconds: null, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
      WhatToSay: {
        id: "WhatToSay", name: "Say", mode: "WhatToSay", visible: true,
        systemPrompt: DEFAULT_PROMPTS.WhatToSay, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: false,
        includeCustomInstructions: true, includeDetectedQuestion: true,
        webSearch: false,
        transcriptWindowSeconds: 60, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
      Shorten: {
        id: "Shorten", name: "Short", mode: "Shorten", visible: true,
        systemPrompt: DEFAULT_PROMPTS.Shorten, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: false,
        includeCustomInstructions: true, includeDetectedQuestion: true,
        webSearch: false,
        transcriptWindowSeconds: 30, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
      FollowUp: {
        id: "FollowUp", name: "F/U", mode: "FollowUp", visible: true,
        systemPrompt: DEFAULT_PROMPTS.FollowUp, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: false,
        includeCustomInstructions: true, includeDetectedQuestion: false,
        webSearch: false,
        transcriptWindowSeconds: null, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
      Recap: {
        id: "Recap", name: "Recap", mode: "Recap", visible: true,
        systemPrompt: DEFAULT_PROMPTS.Recap, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: false,
        includeCustomInstructions: false, includeDetectedQuestion: false,
        webSearch: false,
        transcriptWindowSeconds: 0, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
      AskQuestion: {
        id: "AskQuestion", name: "Ask", mode: "AskQuestion", visible: true,
        systemPrompt: DEFAULT_PROMPTS.AskQuestion, isDefaultPrompt: true,
        includeTranscript: true, includeRagChunks: true,
        includeCustomInstructions: true, includeDetectedQuestion: false,
        webSearch: true,
        transcriptWindowSeconds: null, ragTopK: null, temperature: null,
        isBuiltIn: true,
      },
    },
    defaultsVersion: DEFAULTS_VERSION,
  };
}

/** Compose instruction presets into a prefix string. */
function composeInstructions(presets: InstructionPresets, custom: string): string {
  const parts: string[] = [];
  if (presets.tone) parts.push(`${presets.tone} tone.`);
  if (presets.format) {
    const formatMap: Record<string, string> = {
      bullets: "Use bullet points.",
      paragraphs: "Use paragraphs.",
      numbered: "Use a numbered list.",
      oneliner: "Keep it to one line.",
    };
    parts.push(formatMap[presets.format] || `Use ${presets.format} format.`);
  }
  if (presets.length) {
    const lengthMap: Record<string, string> = {
      brief: "Brief responses.",
      standard: "Standard length responses.",
      detailed: "Detailed responses.",
    };
    parts.push(lengthMap[presets.length] || `${presets.length} responses.`);
  }
  if (presets.opinion === "add") {
    parts.push(
      "After answering based on the provided context, add a short section '## My Take' with your own analysis, interpretation, or recommendation — clearly separated from the factual answer above."
    );
  }
  const prefix = parts.join(" ");
  if (prefix && custom) return `${prefix} ${custom}`;
  return prefix || custom;
}

interface AIActionsState {
  configs: AllActionConfigs;
  isLoaded: boolean;

  loadConfigs: () => Promise<void>;
  saveConfigs: () => Promise<void>;
  updateGlobalDefaults: (defaults: Partial<GlobalDefaults>) => void;
  updateActionConfig: (mode: string, patch: Partial<ActionConfig>) => void;
  resetActionPrompt: (mode: string) => void;
  addCustomAction: (name: string, prompt: string) => void;
  removeCustomAction: (mode: string) => void;
  setInstructionPresets: (presets: InstructionPresets) => void;
  setCustomInstructions: (text: string) => void;
  getComposedInstructions: () => string;
}

export const useAIActionsStore = create<AIActionsState>((set, get) => ({
  configs: createDefaultConfigs(),
  isLoaded: false,

  loadConfigs: async () => {
    try {
      const store = await getStore();
      const saved = await store.get<AllActionConfigs>(STORE_KEY);
      if (saved) {
        // Merge saved configs with defaults to handle new built-in actions and settings
        const merged = withDefaults(saved);
        set({ configs: merged, isLoaded: true });
        // Brought up to new defaults: keep them, so the step is done once.
        if (saved.defaultsVersion !== DEFAULTS_VERSION) {
          get().saveConfigs().catch(() => {});
        }
        // Sync to backend (action configs + composed instructions)
        sendToBackend(merged).catch((e) =>
          console.warn("[aiActionsStore] Failed to sync configs to backend:", e)
        );
        // Also sync composed instructions to ContextManager (belt-and-suspenders)
        const composed = composeInstructions(merged.instructionPresets, merged.customInstructions);
        if (composed) {
          ipcSetCustomInstructions(composed).catch(() => {});
        }
      } else {
        // No saved config — try loading from backend
        try {
          const backendConfigs = await getActionConfigs();
          set({ configs: withoutPreciseTexts(backendConfigs), isLoaded: true });
        } catch {
          // Use defaults
          set({ isLoaded: true });
        }
        // Nothing saved means nothing was sent: with the preview on already, the backend would keep
        // the built-in prompts. With it off no call is made here, as before the preview existed.
        if (preciseHintsOn() || spokenOrdersOn()) {
          sendToBackend(get().configs).catch((e) =>
            console.warn("[aiActionsStore] Failed to sync configs to backend:", e)
          );
        }
      }
    } catch (err) {
      console.error("[aiActionsStore] Failed to load configs:", err);
      set({ isLoaded: true });
    }
  },

  saveConfigs: async () => {
    const { configs } = get();
    const mine = fingerprint(configs);
    let recorded = false;
    try {
      const store = await getStore();
      ownSaves.push(mine);
      recorded = true;
      if (ownSaves.length > OWN_SAVES_KEPT) ownSaves.shift();
      await store.set(STORE_KEY, configs);
    } catch (e) {
      // Nothing was saved, so no notice of it will come back. Only take back
      // the entry this call recorded: an equal one may belong to another save.
      if (recorded) {
        const at = ownSaves.lastIndexOf(mine);
        if (at >= 0) ownSaves.splice(at, 1);
      }
      console.error("[aiActionsStore] Failed to persist:", e);
    }
    // Sync to backend
    sendToBackend(configs).catch((e) =>
      console.warn("[aiActionsStore] Failed to sync to backend:", e)
    );
  },

  updateGlobalDefaults: (defaults) => {
    set((state) => ({
      configs: {
        ...state.configs,
        globalDefaults: { ...state.configs.globalDefaults, ...defaults },
      },
    }));
    // Auto-save after state update
    setTimeout(() => get().saveConfigs(), 0);
  },

  updateActionConfig: (mode, patch) => {
    set((state) => {
      const existing = state.configs.actions[mode];
      if (!existing) return state;
      return {
        configs: {
          ...state.configs,
          actions: {
            ...state.configs.actions,
            [mode]: { ...existing, ...patch },
          },
        },
      };
    });
    setTimeout(() => get().saveConfigs(), 0);
  },

  resetActionPrompt: (mode) => {
    const defaultPrompt = DEFAULT_PROMPTS[mode];
    if (!defaultPrompt) return;
    set((state) => {
      const existing = state.configs.actions[mode];
      if (!existing) return state;
      return {
        configs: {
          ...state.configs,
          actions: {
            ...state.configs.actions,
            [mode]: {
              ...existing,
              systemPrompt: defaultPrompt,
              isDefaultPrompt: true,
            },
          },
        },
      };
    });
    setTimeout(() => get().saveConfigs(), 0);
  },

  addCustomAction: (name, prompt) => {
    const id = `custom_${Date.now()}`;
    const newAction: ActionConfig = {
      id,
      name,
      mode: id,
      visible: true,
      systemPrompt: prompt,
      isDefaultPrompt: false,
      includeTranscript: true,
      includeRagChunks: true,
      includeCustomInstructions: true,
      includeDetectedQuestion: true,
      webSearch: false,
      transcriptWindowSeconds: null,
      ragTopK: null,
      temperature: null,
      isBuiltIn: false,
    };
    set((state) => ({
      configs: {
        ...state.configs,
        actions: { ...state.configs.actions, [id]: newAction },
      },
    }));
    setTimeout(() => get().saveConfigs(), 0);
  },

  removeCustomAction: (mode) => {
    set((state) => {
      const { [mode]: _, ...rest } = state.configs.actions;
      return {
        configs: { ...state.configs, actions: rest },
      };
    });
    setTimeout(() => get().saveConfigs(), 0);
  },

  setInstructionPresets: (presets) => {
    set((state) => ({
      configs: {
        ...state.configs,
        instructionPresets: presets,
      },
    }));
    // Sync composed instructions (presets + custom text) to ContextManager
    const composed = composeInstructions(presets, get().configs.customInstructions);
    ipcSetCustomInstructions(composed).catch(() => {});
    setTimeout(() => get().saveConfigs(), 0);
  },

  setCustomInstructions: (text) => {
    set((state) => ({
      configs: {
        ...state.configs,
        customInstructions: text,
      },
    }));
    // Sync composed instructions (presets + custom text) to ContextManager
    const composed = composeInstructions(get().configs.instructionPresets, text);
    ipcSetCustomInstructions(composed).catch(() => {});
    setTimeout(() => get().saveConfigs(), 0);
  },

  getComposedInstructions: () => {
    const { configs } = get();
    return composeInstructions(configs.instructionPresets, configs.customInstructions);
  },
}));

/**
 * Keeps this window's AI settings in step with what the other window saves.
 * Auto-Answer and question cards run in the overlay, but their switches are
 * usually flipped in the launcher's Settings; without this the overlay kept
 * the values it read at app start. The saving window already told the backend,
 * so this only updates the window's own copy.
 */
export async function watchSavedActionConfigs(): Promise<() => void> {
  const store = await getStore();
  return store.onKeyChange<AllActionConfigs>(STORE_KEY, (saved) => {
    if (!saved) return;
    const own = ownSaves.indexOf(fingerprint(saved));
    if (own >= 0) {
      ownSaves.splice(own, 1);
      return;
    }
    useAIActionsStore.setState({ configs: withDefaults(saved), isLoaded: true });
  });
}

// The preview was turned on or off (here, in the other window, or read from disk at start): the
// backend gets the prompts that go with it at once. The saved settings stay as they are.
try {
  useConfigStore.subscribe?.((state, before) => {
    // With the preview on, the "Read the screen" button coming or going (screen reading, the answer
    // provider) changes the Screen rule that is sent. With it off nothing more is sent than before.
    const buttonChanged = state.preciseHints === true && readButtonShown(state) !== readButtonShown(before);
    // The "spoken requests" preview adds the order rule to the built-in Assist prompt.
    const ordersChanged = (state.spokenRequests === true) !== (before.spokenRequests === true);
    if (state.preciseHints === before.preciseHints && !buttonChanged && !ordersChanged) return;
    const { configs, isLoaded } = useAIActionsStore.getState();
    // Not loaded yet: `loadConfigs` sends them, with the preview as it is then.
    if (!isLoaded) return;
    sendToBackend(configs).catch((e) =>
      console.warn("[aiActionsStore] Failed to sync configs to backend:", e)
    );
  });
} catch {
  // Without the settings store (a test that replaces it) the built-in prompts go.
}
