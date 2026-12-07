// Uncertain words (on the Transcription page): mark the words the transcription was not sure of. The switch is
// the everyday choice; how many words get marked is a choice of three, and the exact threshold is in Advanced.

import { useConfigStore } from "../stores/configStore";
import { RangeInput } from "../ui/RangeInput";
import { useT } from "../i18n";
import { SettingRow, Switch } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { ChoiceCards } from "./ChoiceCards";

/** The three plain choices and the threshold each stands for. */
const LEVELS = [
  { id: "few", threshold: 0.5 },
  { id: "normal", threshold: 0.7 },
  { id: "many", threshold: 0.85 },
] as const;
type LevelId = (typeof LEVELS)[number]["id"];

export function ConfidenceSettings({ forceOpen = false }: { forceOpen?: boolean } = {}) {
  const t = useT("settings");
  const confidenceHighlightEnabled = useConfigStore((s) => s.confidenceHighlightEnabled);
  const setConfidenceHighlightEnabled = useConfigStore((s) => s.setConfidenceHighlightEnabled);
  const confidenceThreshold = useConfigStore((s) => s.confidenceThreshold);
  const setConfidenceThreshold = useConfigStore((s) => s.setConfidenceThreshold);

  const thresholdPercent = Math.round(confidenceThreshold * 100);
  // A threshold set by hand in Advanced shows no plain choice as chosen.
  const level: LevelId | null = LEVELS.find((l) => Math.abs(l.threshold - confidenceThreshold) < 0.001)?.id ?? null;

  return (
    <div className="flex flex-col gap-4">
      <SettingsSection title={t("confidence.title")}>
        <SettingRow
          label={t("confidence.enabled.label")}
          description={t("confidence.enabled.description")}
          help={{ body: t("confidence.enabled.help"), defaultValue: t("common:on") }}
        >
          <Switch checked={confidenceHighlightEnabled} onChange={setConfidenceHighlightEnabled} aria-label={t("confidence.enabled.label")} />
        </SettingRow>

        {confidenceHighlightEnabled && (
          <SettingRow label={t("confidence.level.label")} help={{ body: t("confidence.level.help"), defaultValue: t("confidence.level.normal") }} layout="stacked">
            <ChoiceCards<LevelId>
              label={t("confidence.level.label")}
              columns={3}
              value={level}
              onChange={(id) => setConfidenceThreshold(LEVELS.find((l) => l.id === id)?.threshold ?? 0.7)}
              options={LEVELS.map((l) => ({ value: l.id, label: t(`confidence.level.${l.id}`) }))}
            />
          </SettingRow>
        )}
      </SettingsSection>

      <AdvancedSection title={t("confidence.advancedTitle")} description={t("confidence.threshold.description")} forceOpen={forceOpen}>
        <SettingsSection>
          <SettingRow
            label={t("confidence.threshold.label")}
            description={t("confidence.threshold.description")}
            help={{ body: t("confidence.threshold.help"), defaultValue: "70%" }}
            disabled={!confidenceHighlightEnabled}
            disabledReason={confidenceHighlightEnabled ? undefined : t("confidence.threshold.disabledReason")}
            layout="stacked"
          >
            {({ controlId }) => (
              <div>
                <div className="flex items-center gap-3">
                  <RangeInput
                    id={controlId}
                    min={0}
                    max={1}
                    step={0.05}
                    value={confidenceThreshold}
                    onChange={(e) => setConfidenceThreshold(parseFloat(e.target.value))}
                    disabled={!confidenceHighlightEnabled}
                    className="w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                  />
                  <span className="w-10 shrink-0 text-right text-sm font-semibold tabular-nums text-foreground">{thresholdPercent}%</span>
                </div>
                <div className="ui-body mt-1.5 flex justify-between text-muted-foreground">
                  <span>{t("confidence.threshold.never")}</span>
                  <span>{t("confidence.threshold.half")}</span>
                  <span>{t("confidence.threshold.always")}</span>
                </div>
              </div>
            )}
          </SettingRow>
        </SettingsSection>
      </AdvancedSection>
    </div>
  );
}
