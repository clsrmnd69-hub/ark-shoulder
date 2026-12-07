import { useEffect } from "react";
import { DEFAULT_NOTETAKER_SETTINGS, useLiveNotesStore } from "../stores/liveNotesStore";
import { useLiveBriefStore } from "../stores/liveBriefStore";
import { ModelField } from "../models/ModelField";
import { CAP_CHOICES } from "../live-notes/NotesSettingsForm";
import { BRIEF_CAP_CHOICES } from "../live-brief/BriefSettingsForm";
import type { BriefSettings, NotetakerSettings } from "../lib/types";
import { Select, SettingRow, Switch } from "../ui";
import { useT } from "../i18n";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { ChoiceCards } from "./ChoiceCards";

/** What a limit shows before the backend has said (it owns the default): the middle choice. */
const SHOWN_DEFAULT_CAP = 120000;
const LANGUAGE_CODES = ["meeting", "en", "es", "fr", "de", "it", "pt", "nl", "ja", "ko", "zh", "ar", "hi"] as const;
const CAP_LEVELS = ["veryLow", "low", "medium", "high", "veryHigh"] as const;

/** A usable limit: a positive number, else the default shown (an empty or old value never shows as "undefined"). */
function shownCap(cap: unknown): number {
  return typeof cap === "number" && Number.isFinite(cap) && cap > 0 ? cap : SHOWN_DEFAULT_CAP;
}

/** The limit in plain words (low, medium, high...) instead of a count of tokens. */
function CapSelect({ value, choices, label, onChange }: { value: number; choices: readonly number[]; label: string; onChange: (cap: number) => void }) {
  const t = useT("settings");
  const list = choices.includes(value) ? [...choices] : [...choices, value].sort((a, b) => a - b);
  return (
    <Select
      label={label}
      className="w-56"
      value={String(value)}
      onChange={(v) => onChange(Number(v))}
      options={list.map((c) => {
        const level = CAP_LEVELS[choices.indexOf(c)];
        return { value: String(c), label: level ? t(`liveNotes.cap.levels.${level}`) : t("liveNotes.cap.custom") };
      })}
    />
  );
}

/** Settings for the two meeting helpers that run beside live answers: the notes and the project reminder. */
export function LiveNotesSettings() {
  const t = useT("settings");
  const rawNotes = useLiveNotesStore((s) => s.settings);
  const rawBrief = useLiveBriefStore((s) => s.settings);
  // Whatever the backend sent, every field the page shows has a value.
  const notes: NotetakerSettings | null = rawNotes ? { ...DEFAULT_NOTETAKER_SETTINGS, ...rawNotes } : null;
  const brief: BriefSettings | null = rawBrief && typeof rawBrief === "object" && !Array.isArray(rawBrief) ? rawBrief : null;

  useEffect(() => {
    const offs: Array<() => void> = [];
    let gone = false;
    const keep = (p: Promise<() => void>) => void p.then((u) => (gone ? u() : offs.push(u))).catch(() => {});
    keep(useLiveNotesStore.getState().watchSettings());
    keep(useLiveBriefStore.getState().watchSettings());
    return () => {
      gone = true;
      offs.forEach((u) => u());
    };
  }, []);

  const patchNotes = (p: Partial<NotetakerSettings>) => void useLiveNotesStore.getState().patchSettings(p);
  const patchBrief = (p: Partial<BriefSettings>) => void useLiveBriefStore.getState().patchSettings(p);

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection title={t("liveNotes.notesTitle")} description={t("liveNotes.notesDescription")}>
        {notes && (
          <SettingRow
            label={t("liveNotes.enabled.label")}
            description={t("liveNotes.enabled.description")}
            help={{ body: t("liveNotes.enabled.help"), defaultValue: t("common:off") }}
          >
            <Switch checked={notes.enabled} onChange={(enabled) => patchNotes({ enabled })} aria-label={t("liveNotes.enabled.label")} />
          </SettingRow>
        )}
        {/* The choices only matter when the notes are on. */}
        {notes?.enabled && (
          <SettingRow label={t("liveNotes.scope.label")} help={{ body: t("liveNotes.scope.help"), defaultValue: t("liveNotes.scope.meeting") }} layout="stacked">
            <ChoiceCards
              label={t("liveNotes.scope.label")}
              columns={2}
              value={notes.scope}
              onChange={(scope) => patchNotes({ scope })}
              options={[
                { value: "meeting", label: t("liveNotes.scope.meeting") },
                { value: "every", label: t("liveNotes.scope.every") },
              ]}
            />
          </SettingRow>
        )}
        {notes?.enabled && (
          <SettingRow label={t("liveNotes.updates.label")} help={{ body: t("liveNotes.updates.help"), defaultValue: t("liveNotes.updates.automatic") }} layout="stacked">
            <ChoiceCards
              label={t("liveNotes.updates.label")}
              columns={2}
              value={notes.update_mode}
              onChange={(update_mode) => patchNotes({ update_mode })}
              options={[
                { value: "automatic", label: t("liveNotes.updates.automatic"), description: t("liveNotes.updates.automaticDescription") },
                { value: "manual", label: t("liveNotes.updates.manual"), description: t("liveNotes.updates.description") },
              ]}
            />
          </SettingRow>
        )}
        {notes?.enabled && (
          <SettingRow label={t("liveNotes.detail.label")} help={{ body: t("liveNotes.detail.help"), defaultValue: t("liveNotes.detail.standard") }} layout="stacked">
            <ChoiceCards
              label={t("liveNotes.detail.label")}
              columns={3}
              value={notes.detail}
              onChange={(detail) => patchNotes({ detail })}
              options={[
                { value: "brief", label: t("liveNotes.detail.brief") },
                { value: "standard", label: t("liveNotes.detail.standard") },
                { value: "detailed", label: t("liveNotes.detail.detailed") },
              ]}
            />
          </SettingRow>
        )}
        {notes?.enabled && (
          <SettingRow label={t("liveNotes.language.label")} help={{ body: t("liveNotes.language.help"), defaultValue: t("liveNotes.languages.meeting") }}>
            <Select
              label={t("liveNotes.language.label")}
              className="w-56"
              value={notes.language || "meeting"}
              onChange={(language) => patchNotes({ language })}
              options={LANGUAGE_CODES.map((value) => ({ value, label: t(`liveNotes.languages.${value}`) }))}
            />
          </SettingRow>
        )}
      </SettingsSection>

      <SettingsSection title={t("liveNotes.briefTitle")} description={t("liveNotes.briefDescription")} />

      <AdvancedSection description={t("liveNotes.advancedDescription")}>
        {notes && (
          <SettingsSection title={t("liveNotes.notesTitle")}>
            <SettingRow label={t("liveNotes.model.label")} help={{ term: "llm", body: t("liveNotes.model.help"), defaultValue: t("liveNotes.model.default") }} layout="stacked">
              <ModelField value={{ provider: notes.provider, model: notes.model, effort: notes.effort }} onChange={(c) => patchNotes(c)} />
            </SettingRow>
            <SettingRow
              label={t("liveNotes.cap.label")}
              description={t("liveNotes.cap.notesDescription")}
              help={{ body: t("liveNotes.cap.help"), defaultValue: t("liveNotes.cap.levels.medium") }}
            >
              <CapSelect label={t("liveNotes.cap.label")} value={shownCap(notes.cap)} choices={CAP_CHOICES} onChange={(cap) => patchNotes({ cap })} />
            </SettingRow>
            <SettingRow
              label={t("liveNotes.colors.label")}
              description={t("liveNotes.colors.description")}
              help={{ body: t("liveNotes.colors.help"), defaultValue: t("common:on") }}
            >
              <Switch checked={notes.colors} onChange={(colors) => patchNotes({ colors })} aria-label={t("liveNotes.colors.label")} />
            </SettingRow>
          </SettingsSection>
        )}
        {brief && (
          <SettingsSection title={t("liveNotes.briefTitle")}>
            <SettingRow label={t("liveNotes.model.label")} help={{ term: "llm", body: t("liveNotes.briefModel.help"), defaultValue: t("liveNotes.model.default") }} layout="stacked">
              <ModelField value={{ provider: brief.provider, model: brief.model, effort: brief.effort }} onChange={(c) => patchBrief(c)} />
            </SettingRow>
            <SettingRow
              label={t("liveNotes.cap.label")}
              description={t("liveNotes.cap.briefDescription")}
              help={{ body: t("liveNotes.cap.briefHelp"), defaultValue: t("liveNotes.cap.levels.medium") }}
            >
              <CapSelect label={t("liveNotes.cap.label")} value={shownCap(brief.cap)} choices={BRIEF_CAP_CHOICES} onChange={(cap) => patchBrief({ cap })} />
            </SettingRow>
          </SettingsSection>
        )}
      </AdvancedSection>
    </div>
  );
}
