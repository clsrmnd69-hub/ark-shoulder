// The noise around you (on the Audio page): how sensitive ARK Shoulder is to voices and how much background
// noise it ignores, picked by the kind of place you are in.

import { useConfigStore } from "../stores/configStore";
import { NOISE_PRESETS } from "../lib/scenarios";
import { useT } from "../i18n";
import { Select, SettingRow } from "../ui";
import { SettingsSection } from "./SettingsSection";

const NONE = "none";

export function NoisePresetSettings() {
  const t = useT("settings");
  const noisePreset = useConfigStore((s) => s.noisePreset);
  const setNoisePreset = useConfigStore((s) => s.setNoisePreset);

  const current = NOISE_PRESETS.find((p) => p.id === noisePreset) ?? null;
  const nameOf = (id: string) => t(`noise.presets.${id}.name`);
  const descriptionOf = (id: string) => t(`noise.presets.${id}.description`);

  return (
    <SettingsSection title={t("noise.title")} description={t("noise.description")}>
      <SettingRow
        label={t("noise.label")}
        description={current ? descriptionOf(current.id) : t("noise.none.description")}
        help={{ body: t("noise.help"), defaultValue: t("noise.none.name") }}
      >
        <Select
          label={t("noise.label")}
          className="w-64"
          value={current ? current.id : NONE}
          onChange={(v) => setNoisePreset(v === NONE ? null : (v as typeof noisePreset))}
          options={[
            { value: NONE, label: t("noise.none.name"), description: t("noise.none.description") },
            ...NOISE_PRESETS.map((p) => ({ value: p.id, label: nameOf(p.id), description: descriptionOf(p.id) })),
          ]}
        />
      </SettingRow>
    </SettingsSection>
  );
}
