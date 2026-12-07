// AI Scenario settings: manage built-in and custom scenarios with prompt editing.

import { useState, useCallback } from "react";
import { useScenarioStore } from "../stores/scenarioStore";
import { BUILT_IN_SCENARIOS } from "../lib/scenarios";
import type { AIScenario, ScenarioTemplate } from "../lib/types";
import { RotateCcw, Plus, Copy, Trash2, Edit2, Check, X } from "lucide-react";
import { useT } from "../i18n";
import { Button, SettingRow, Tooltip } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { ChoiceCards } from "./ChoiceCards";

type PromptKey = keyof Pick<ScenarioTemplate, "system_prompt" | "summary_prompt" | "question_detection_prompt">;

const PROMPT_FIELDS: PromptKey[] = ["system_prompt", "summary_prompt", "question_detection_prompt"];

/** A built-in scenario's name and description in the current language (custom ones are the person's own words). */
function useScenarioText() {
  const t = useT("settings");
  return {
    name: (s: ScenarioTemplate) => (s.is_custom ? s.name : t(`scenarios.builtin.${s.id}.name`, { defaultValue: s.name })),
    description: (s: ScenarioTemplate) => (s.is_custom ? s.description : t(`scenarios.builtin.${s.id}.description`, { defaultValue: s.description })),
  };
}

// ── One prompt: a row with its own edit area ──
function PromptCard({
  field,
  value,
  defaultValue,
  isModified,
  onSave,
  onReset,
}: {
  field: PromptKey;
  value: string;
  defaultValue: string | undefined;
  isModified: boolean;
  onSave: (value: string) => void;
  onReset: () => void;
}) {
  const t = useT("settings");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const label = t(`scenarios.prompts.${field}.label`);

  function handleEdit() {
    setDraft(value);
    setEditing(true);
    setOpen(true);
  }

  function handleSave() {
    onSave(draft);
    setEditing(false);
  }

  function handleCancel() {
    setDraft(value);
    setEditing(false);
  }

  function handleReset() {
    onReset();
    setEditing(false);
  }

  return (
    <SettingRow
      label={label}
      description={t(`scenarios.prompts.${field}.description`)}
      help={{ body: t(`scenarios.prompts.${field}.help`) }}
      layout="stacked"
    >
      {({ controlId }) => (
        <div>
          {!open && (
            <span className="flex flex-wrap items-center gap-2">
              <Tooltip content={t("scenarios.prompts.editHelp")}>
                <Button size="sm" onClick={handleEdit} aria-label={t("scenarios.prompts.editAria", { prompt: label })}>
                  <Edit2 className="h-3.5 w-3.5" aria-hidden />
                  {t("scenarios.prompts.edit")}
                </Button>
              </Tooltip>
              {isModified && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("scenarios.modified")}</span>}
              {isModified && defaultValue !== undefined && (
                <Tooltip content={t("scenarios.prompts.resetHelp")}>
                  <Button size="sm" variant="ghost" onClick={handleReset} aria-label={t("scenarios.prompts.resetAria", { prompt: label })}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                    {t("scenarios.prompts.reset")}
                  </Button>
                </Tooltip>
              )}
            </span>
          )}

          {open && editing && (
            <div className="mt-1 flex flex-col gap-2">
              <textarea
                id={controlId}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={8}
                className="w-full resize-y rounded-lg border border-border/40 bg-background/60 px-3 py-2.5 font-mono text-sm leading-relaxed text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
                autoFocus
              />
              <div className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    handleCancel();
                    setOpen(false);
                  }}
                >
                  <X className="h-3 w-3" aria-hidden />
                  {t("scenarios.cancel")}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    handleSave();
                    setOpen(false);
                  }}
                >
                  <Check className="h-3 w-3" aria-hidden />
                  {t("scenarios.save")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </SettingRow>
  );
}

// ── Name a new or cloned scenario ──
function NameScenarioForm({
  onConfirm,
  onCancel,
  mode,
  initialName,
}: {
  onConfirm: (name: string) => void;
  onCancel: () => void;
  mode: "create" | "clone";
  initialName: string;
}) {
  const t = useT("settings");
  const [name, setName] = useState(initialName);
  const label = mode === "clone" ? t("scenarios.form.cloneLabel") : t("scenarios.form.createLabel");

  return (
    <div className="mt-3 rounded-xl border border-border/30 bg-card/60 px-4 py-2 shadow-lg">
      <SettingRow label={label} help={{ body: t(mode === "clone" ? "scenarios.form.cloneHelp" : "scenarios.form.createHelp") }} layout="stacked">
        {({ controlId }) => (
          <div>
            <input
              id={controlId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("scenarios.form.placeholder")}
              className="mb-3 w-full rounded-lg border border-border/40 bg-background/60 px-3 py-2 text-sm text-foreground placeholder-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim()) onConfirm(name.trim());
                if (e.key === "Escape") onCancel();
              }}
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={onCancel}>
                {t("scenarios.cancel")}
              </Button>
              <Button size="sm" variant="primary" onClick={() => name.trim() && onConfirm(name.trim())} disabled={!name.trim()}>
                {mode === "clone" ? t("scenarios.form.clone") : t("scenarios.form.create")}
              </Button>
            </div>
          </div>
        )}
      </SettingRow>
    </div>
  );
}

// ── Main component ──

export function ScenarioSettings() {
  const t = useT("settings");
  const text = useScenarioText();
  const activeScenarioId = useScenarioStore((s) => s.activeScenarioId);
  const customScenarios = useScenarioStore((s) => s.customScenarios);
  const scenarioOverrides = useScenarioStore((s) => s.scenarioOverrides);
  const setActiveScenario = useScenarioStore((s) => s.setActiveScenario);
  const updatePrompt = useScenarioStore((s) => s.updatePrompt);
  const resetScenarioOverrides = useScenarioStore((s) => s.resetScenarioOverrides);
  const createCustomScenario = useScenarioStore((s) => s.createCustomScenario);
  const updateCustomScenario = useScenarioStore((s) => s.updateCustomScenario);
  const deleteCustomScenario = useScenarioStore((s) => s.deleteCustomScenario);
  const cloneScenario = useScenarioStore((s) => s.cloneScenario);

  const [showCreate, setShowCreate] = useState(false);
  const [cloneSourceId, setCloneSourceId] = useState<string | null>(null);

  const allScenarios: ScenarioTemplate[] = [...BUILT_IN_SCENARIOS, ...customScenarios];

  const activeTemplate = allScenarios.find((s) => s.id === activeScenarioId) ?? BUILT_IN_SCENARIOS[0];

  // For built-ins, merge with overrides to get current values
  const builtInBase = BUILT_IN_SCENARIOS.find((s) => s.id === activeScenarioId);
  const overrides = scenarioOverrides[activeScenarioId] ?? {};
  const currentTemplate: ScenarioTemplate = activeTemplate.is_custom ? activeTemplate : { ...activeTemplate, ...overrides };

  function getFieldValue(field: PromptKey) {
    return currentTemplate[field];
  }

  function getDefaultValue(field: PromptKey) {
    if (activeTemplate.is_custom) return undefined;
    return builtInBase?.[field];
  }

  function isFieldModified(field: PromptKey) {
    if (activeTemplate.is_custom) return false;
    return field in overrides;
  }

  const hasAnyOverride = Object.keys(overrides).length > 0;

  const handleCreateCustom = useCallback(
    (name: string) => {
      const newScenario: ScenarioTemplate = {
        id: `custom_${Date.now()}`,
        name,
        description: t("scenarios.custom.description"),
        system_prompt: "You are an AI meeting assistant.",
        summary_prompt: "Summarize this meeting with key points and action items.",
        question_detection_prompt: "Detect questions from participants that need follow-up.",
        is_custom: true,
      };
      createCustomScenario(newScenario);
      setActiveScenario(newScenario.id as AIScenario);
      setShowCreate(false);
    },
    [createCustomScenario, setActiveScenario, t],
  );

  const handleClone = useCallback(
    (name: string) => {
      if (!cloneSourceId) return;
      const cloned = cloneScenario(cloneSourceId, name);
      if (cloned) {
        setActiveScenario(cloned.id as AIScenario);
      }
      setCloneSourceId(null);
    },
    [cloneSourceId, cloneScenario, setActiveScenario],
  );

  return (
    <div className="flex flex-col gap-6">
      <SettingsSection>
        <SettingRow
          label={t("scenarios.active.label")}
          description={t("scenarios.active.description")}
          help={{ body: t("scenarios.active.help"), defaultValue: t("scenarios.builtin.team_meeting.name") }}
          layout="stacked"
        >
          <ChoiceCards
            label={t("scenarios.active.label")}
            columns={2}
            value={activeTemplate.id}
            onChange={(v) => setActiveScenario(v as AIScenario)}
            options={allScenarios.map((sc) => ({
              value: sc.id,
              label: sc.is_custom ? t("scenarios.customSuffix", { name: sc.name }) : text.name(sc),
              description: text.description(sc),
            }))}
          />
        </SettingRow>

        <div className="flex flex-wrap items-center gap-2">
          <Tooltip content={t("scenarios.create.help")}>
            <Button
              size="sm"
              onClick={() => {
                setShowCreate(true);
                setCloneSourceId(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              {t("scenarios.create.label")}
            </Button>
          </Tooltip>
          <Tooltip content={t("scenarios.clone.help")}>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setCloneSourceId(activeScenarioId);
                setShowCreate(false);
              }}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden />
              {t("scenarios.clone.label")}
            </Button>
          </Tooltip>
          {currentTemplate.is_custom && (
            <Tooltip content={t("scenarios.delete.help")}>
              <Button size="sm" variant="ghost" aria-label={t("scenarios.delete.aria")} onClick={() => deleteCustomScenario(activeScenarioId)}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                {t("scenarios.delete.label")}
              </Button>
            </Tooltip>
          )}
          {hasAnyOverride && !currentTemplate.is_custom && (
            <>
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("scenarios.modified")}</span>
              <Tooltip content={t("scenarios.resetAll.help")}>
                <Button size="sm" variant="ghost" onClick={() => resetScenarioOverrides(activeScenarioId)}>
                  <RotateCcw className="h-3 w-3" aria-hidden />
                  {t("scenarios.resetAll.label")}
                </Button>
              </Tooltip>
            </>
          )}
        </div>

        {showCreate && <NameScenarioForm mode="create" initialName="" onConfirm={handleCreateCustom} onCancel={() => setShowCreate(false)} />}
        {cloneSourceId && (
          <NameScenarioForm
            mode="clone"
            initialName={t("scenarios.form.copyName", { name: text.name(currentTemplate) })}
            onConfirm={handleClone}
            onCancel={() => setCloneSourceId(null)}
          />
        )}
      </SettingsSection>

      <AdvancedSection title={t("scenarios.prompts.title")} description={t("scenarios.prompts.advancedDescription", { name: text.name(currentTemplate) })}>
        <SettingsSection>
          {PROMPT_FIELDS.map((field) => (
            <PromptCard
              key={`${activeScenarioId}-${field}`}
              field={field}
              value={getFieldValue(field)}
              defaultValue={getDefaultValue(field)}
              isModified={isFieldModified(field)}
              onSave={(val) => {
                if (currentTemplate.is_custom) {
                  updateCustomScenario({ ...currentTemplate, [field]: val });
                } else {
                  updatePrompt(activeScenarioId, field, val);
                }
              }}
              onReset={() => {
                if (!currentTemplate.is_custom) {
                  // Remove this specific override
                  const state = useScenarioStore.getState();
                  const existing = { ...state.scenarioOverrides[activeScenarioId] };
                  delete existing[field];
                  if (Object.keys(existing).length === 0) {
                    resetScenarioOverrides(activeScenarioId);
                  } else {
                    updatePrompt(activeScenarioId, field, getDefaultValue(field) ?? "");
                    // Immediately re-reset since updatePrompt would re-add it: use resetOverrides instead
                    resetScenarioOverrides(activeScenarioId);
                  }
                }
              }}
            />
          ))}
        </SettingsSection>
      </AdvancedSection>
    </div>
  );
}
