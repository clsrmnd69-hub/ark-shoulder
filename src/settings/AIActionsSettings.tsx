import { useState, useEffect, useCallback, useMemo } from "react";
import { RangeInput } from "../ui/RangeInput";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { useConfigStore } from "../stores/configStore";
import type { ActionConfig, InstructionPresets } from "../lib/types";
import { ChevronDown, ChevronRight, RotateCcw, Trash2, Plus } from "lucide-react";
import { isCliAgent } from "../lib/cliAgents";
import { useT } from "../i18n";
import { liveActionName } from "../overlay/liveActionNames";
import { Button, IconButton, Select, SettingRow, Switch, Tooltip } from "../ui";
import { SettingsSection } from "./SettingsSection";
import { AdvancedSection } from "./AdvancedSection";
import { ChoiceCards } from "./ChoiceCards";

// ─── Constants ───────────────────────────────────────────

const BUILT_IN_MODES = ["Assist", "WhatToSay", "Shorten", "FollowUp", "Recap", "AskQuestion"];

const TONES = ["Professional", "Casual", "Formal", "Friendly", "Direct"] as const;
const FORMATS = ["bullets", "paragraphs", "numbered", "oneliner"] as const;
const LENGTHS = ["brief", "standard", "detailed"] as const;
/** The "no preference" choice of a dropdown (the saved value is null). */
const NONE = "none";

const TOP_K_VALUES = [3, 5, 7, 10, 15, 20];

const FIELD =
  "w-full rounded-lg border border-border/50 bg-secondary/30 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-1 focus:ring-primary/20";

// ─── Helpers ─────────────────────────────────────────────

function secsToMin(secs: number): number {
  return Math.round(secs / 60);
}

function minToSecs(min: number): number {
  return min * 60;
}

const RANGE = "min-w-0 flex-1 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50";

/** The temperature in words (no numbers on screen). */
function styleWord(value: number, t: (key: string) => string): string {
  if (value < 0.34) return t("behavior.temperature.precise");
  if (value < 0.67) return t("behavior.temperature.balanced");
  return t("behavior.temperature.creative");
}

const VALUE_CHIP = "shrink-0 rounded-md bg-secondary/50 px-2 py-0.5 text-sm font-medium text-foreground";

// ─── Main Component ──────────────────────────────────────

export function AIActionsSettings() {
  const t = useT("settings-ai");
  const configs = useAIActionsStore((s) => s.configs);
  const loadConfigs = useAIActionsStore((s) => s.loadConfigs);
  const updateGlobalDefaults = useAIActionsStore((s) => s.updateGlobalDefaults);
  const updateActionConfig = useAIActionsStore((s) => s.updateActionConfig);
  const resetActionPrompt = useAIActionsStore((s) => s.resetActionPrompt);
  const addCustomAction = useAIActionsStore((s) => s.addCustomAction);
  const removeCustomAction = useAIActionsStore((s) => s.removeCustomAction);
  const setInstructionPresets = useAIActionsStore((s) => s.setInstructionPresets);
  const setCustomInstructions = useAIActionsStore((s) => s.setCustomInstructions);
  // CLI agent sessions get the transcript as deltas and run without
  // temperature or tools, so those controls don't apply.
  const cliActive = useConfigStore((s) => isCliAgent(s.llmProvider));

  const [expandedActions, setExpandedActions] = useState<Record<string, boolean>>({});
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});
  const [showNewActionForm, setShowNewActionForm] = useState(false);
  const [newActionName, setNewActionName] = useState("");
  const [newActionPrompt, setNewActionPrompt] = useState("");

  useEffect(() => {
    loadConfigs();
  }, []);

  const toggleExpanded = useCallback((mode: string) => {
    setExpandedActions((prev) => ({ ...prev, [mode]: !prev[mode] }));
  }, []);

  const toggleOverride = useCallback((mode: string) => {
    setExpandedOverrides((prev) => ({ ...prev, [mode]: !prev[mode] }));
  }, []);

  /** Clicking the chosen card again clears the choice (no preference). */
  const handlePresetToggle = useCallback(
    (category: keyof InstructionPresets, value: string) => {
      const current = configs.instructionPresets[category];
      const newPresets: InstructionPresets = {
        ...configs.instructionPresets,
        [category]: current === value ? null : value,
      };
      setInstructionPresets(newPresets);
    },
    [configs.instructionPresets, setInstructionPresets]
  );

  /** A dropdown with a "No preference" entry: that entry saves null. */
  const handlePresetSelect = useCallback(
    (category: keyof InstructionPresets, value: string) => {
      setInstructionPresets({ ...configs.instructionPresets, [category]: value === NONE ? null : value });
    },
    [configs.instructionPresets, setInstructionPresets]
  );

  const handleOpinionChange = useCallback(
    (value: string | null) => {
      setInstructionPresets({ ...configs.instructionPresets, opinion: value });
    },
    [configs.instructionPresets, setInstructionPresets]
  );

  const handleGlobalDefaultChange = useCallback(
    (key: string, value: number | boolean) => {
      updateGlobalDefaults({ [key]: value });
    },
    [updateGlobalDefaults]
  );

  const handleAddCustomAction = useCallback(() => {
    if (!newActionName.trim() || !newActionPrompt.trim()) return;
    addCustomAction(newActionName.trim(), newActionPrompt.trim());
    setNewActionName("");
    setNewActionPrompt("");
    setShowNewActionForm(false);
  }, [newActionName, newActionPrompt, addCustomAction]);

  const builtInActions = useMemo(() => BUILT_IN_MODES.map((mode) => configs.actions[mode]).filter(Boolean), [configs.actions]);

  const customActions = useMemo(() => Object.values(configs.actions).filter((a) => !a.isBuiltIn), [configs.actions]);

  const globalWindowMin = secsToMin(configs.globalDefaults.transcriptWindowSeconds);
  const unusedWithCli = t("behavior.cliUnused");

  const presetOptions = (group: "tone" | "format", values: readonly string[]) => [
    { value: NONE, label: t(`style.${group}.none`) },
    ...values.map((v) => ({ value: v, label: t(`style.${group}.options.${v}`) })),
  ];

  return (
    <div className="space-y-6">
      {/* ─── How the AI answers: the everyday choices ─── */}
      <SettingsSection title={t("style.title")} description={t("style.description")}>
        <SettingRow
          label={t("style.tone.label")}
          description={t("style.tone.description")}
          help={{ body: t("style.tone.help"), defaultValue: t("style.tone.none") }}
        >
          <Select
            label={t("style.tone.label")}
            value={configs.instructionPresets.tone ?? NONE}
            onChange={(v) => handlePresetSelect("tone", v)}
            options={presetOptions("tone", TONES)}
            className="w-56"
          />
        </SettingRow>

        <SettingRow
          label={t("style.length.label")}
          help={{ body: t("style.length.help"), defaultValue: t("style.length.default") }}
          layout="stacked"
        >
          <ChoiceCards
            label={t("style.length.label")}
            columns={3}
            value={configs.instructionPresets.length ?? null}
            onChange={(v) => handlePresetToggle("length", v)}
            options={LENGTHS.map((v) => ({ value: v, label: t(`style.length.options.${v}`), description: t(`style.length.descriptions.${v}`) }))}
          />
        </SettingRow>

        <SettingRow
          label={t("style.perspective.label")}
          help={{ body: t("style.perspective.help"), defaultValue: t("style.perspective.default") }}
          layout="stacked"
        >
          <ChoiceCards
            label={t("style.perspective.label")}
            columns={2}
            value={configs.instructionPresets.opinion === "add" ? "add" : "factual"}
            onChange={(v) => handleOpinionChange(v === "add" ? "add" : null)}
            options={[
              { value: "factual", label: t("style.perspective.options.factual"), description: t("style.perspective.descriptions.factual") },
              { value: "add", label: t("style.perspective.options.add"), description: t("style.perspective.descriptions.add") },
            ]}
          />
        </SettingRow>

        <SettingRow
          label={t("style.instructions.label")}
          description={t("style.instructions.description")}
          help={{ body: t("style.instructions.help"), defaultValue: t("style.instructions.default") }}
          layout="stacked"
        >
          {({ controlId }) => (
            <textarea
              id={controlId}
              rows={3}
              value={configs.customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder={t("style.instructions.placeholder")}
              className={`${FIELD} resize-none py-2.5`}
            />
          )}
        </SettingRow>
      </SettingsSection>

      {/* ─── What the AI does by itself during the meeting ─── */}
      <SettingsSection title={t("behavior.title")} description={t("behavior.description")}>
        <SettingRow
          label={t("behavior.questionDetection.label")}
          description={t("behavior.questionDetection.description")}
          help={{ body: t("behavior.questionDetection.help"), defaultValue: t("common:on") }}
        >
          <Switch
            checked={configs.globalDefaults.questionDetection}
            onChange={(v) => handleGlobalDefaultChange("questionDetection", v)}
            aria-label={t("behavior.questionDetection.label")}
          />
        </SettingRow>

        <SettingRow
          label={t("behavior.autoAnswer.label")}
          description={t("behavior.autoAnswer.description")}
          help={{ body: t("behavior.autoAnswer.help"), defaultValue: t("common:off") }}
          disabled={!configs.globalDefaults.questionDetection}
          disabledReason={configs.globalDefaults.questionDetection ? undefined : t("behavior.autoAnswer.disabledReason")}
        >
          <Switch
            checked={configs.globalDefaults.autoTrigger}
            onChange={(v) => handleGlobalDefaultChange("autoTrigger", v)}
            disabled={!configs.globalDefaults.questionDetection}
            aria-label={t("behavior.autoAnswer.label")}
          />
        </SettingRow>
      </SettingsSection>

      {/* ─── Advanced: format, style, how much of the meeting is read, the panel's actions ─── */}
      <AdvancedSection description={t("advanced.description")}>
        <SettingsSection title={t("context.title")}>
          <SettingRow
            label={t("style.format.label")}
            description={t("style.format.description")}
            help={{ body: t("style.format.help"), defaultValue: t("style.format.none") }}
          >
            <Select
              label={t("style.format.label")}
              value={configs.instructionPresets.format ?? NONE}
              onChange={(v) => handlePresetSelect("format", v)}
              options={presetOptions("format", FORMATS)}
              className="w-56"
            />
          </SettingRow>

          <SettingRow
            label={t("behavior.temperature.label")}
            help={{ body: t("behavior.temperature.help"), defaultValue: t("behavior.temperature.default") }}
            disabled={cliActive}
            disabledReason={cliActive ? unusedWithCli : undefined}
            layout="stacked"
          >
            {({ controlId }) => (
              <div>
                <div className="flex items-center gap-3">
                  <RangeInput
                    id={controlId}
                    min={0}
                    max={1}
                    step={0.1}
                    value={configs.globalDefaults.temperature}
                    aria-valuetext={styleWord(configs.globalDefaults.temperature, t)}
                    disabled={cliActive}
                    onChange={(e) => handleGlobalDefaultChange("temperature", Number(e.target.value))}
                    className={RANGE}
                  />
                  <span className={VALUE_CHIP}>{styleWord(configs.globalDefaults.temperature, t)}</span>
                </div>
                <div className="ui-body mt-1 flex justify-between text-muted-foreground">
                  <span>{t("behavior.temperature.precise")}</span>
                  <span>{t("behavior.temperature.creative")}</span>
                </div>
              </div>
            )}
          </SettingRow>

          <SettingRow
            label={t("context.transcriptWindow.label")}
            help={{ body: t("context.transcriptWindow.help"), defaultValue: t("context.transcriptWindow.minutes", { n: 5 }) }}
            disabled={cliActive}
            disabledReason={cliActive ? unusedWithCli : undefined}
            layout="stacked"
          >
            {({ controlId }) => (
              <div>
                <div className="flex items-center gap-3">
                  <RangeInput
                    id={controlId}
                    min={1}
                    max={30}
                    step={1}
                    value={globalWindowMin}
                    aria-valuetext={t("context.transcriptWindow.minutes", { n: globalWindowMin })}
                    disabled={cliActive}
                    onChange={(e) => handleGlobalDefaultChange("transcriptWindowSeconds", minToSecs(Number(e.target.value)))}
                    className={RANGE}
                  />
                  <span className={VALUE_CHIP}>{t("context.transcriptWindow.minutes", { n: globalWindowMin })}</span>
                </div>
                <div className="ui-body mt-1 flex justify-between text-muted-foreground">
                  <span>{t("context.transcriptWindow.scaleMin")}</span>
                  <span>{t("context.transcriptWindow.scaleMax")}</span>
                </div>
              </div>
            )}
          </SettingRow>
        </SettingsSection>

        <SettingsSection title={t("actions.title")} description={t("actions.description")}>
          <div>
            <h4 className="ui-body mb-2 font-semibold text-foreground">{t("actions.builtIn", { n: builtInActions.length })}</h4>
            <div className="divide-y divide-border/20 overflow-hidden rounded-lg border border-border/20">
              {builtInActions.map((action) => (
                <ActionCard
                  key={action.mode}
                  action={action}
                  description={t(`actions.descriptions.${action.mode}`, { defaultValue: "" }) || undefined}
                  isExpanded={!!expandedActions[action.mode]}
                  isOverrideExpanded={!!expandedOverrides[action.mode]}
                  onToggleExpand={() => toggleExpanded(action.mode)}
                  onToggleOverride={() => toggleOverride(action.mode)}
                  onToggleVisible={(visible) => updateActionConfig(action.mode, { visible })}
                  onPromptChange={(systemPrompt) => updateActionConfig(action.mode, { systemPrompt, isDefaultPrompt: false })}
                  onResetPrompt={() => resetActionPrompt(action.mode)}
                  onContextToggle={(k, v) => updateActionConfig(action.mode, { [k]: v })}
                  onOverrideChange={(k, v) => updateActionConfig(action.mode, { [k]: v })}
                  cliActive={cliActive}
                />
              ))}
            </div>
          </div>

          <div>
            <h4 className="ui-body mb-2 font-semibold text-foreground">{t("actions.custom", { n: customActions.length })}</h4>

            {customActions.length > 0 && (
              <div className="divide-y divide-border/20 overflow-hidden rounded-lg border border-border/20">
                {customActions.map((action) => (
                  <ActionCard
                    key={action.mode}
                    action={action}
                    isExpanded={!!expandedActions[action.mode]}
                    isOverrideExpanded={!!expandedOverrides[action.mode]}
                    onToggleExpand={() => toggleExpanded(action.mode)}
                    onToggleOverride={() => toggleOverride(action.mode)}
                    onToggleVisible={(visible) => updateActionConfig(action.mode, { visible })}
                    onPromptChange={(systemPrompt) => updateActionConfig(action.mode, { systemPrompt, isDefaultPrompt: false })}
                    onResetPrompt={undefined}
                    onContextToggle={(k, v) => updateActionConfig(action.mode, { [k]: v })}
                    onOverrideChange={(k, v) => updateActionConfig(action.mode, { [k]: v })}
                    cliActive={cliActive}
                    onDelete={() => removeCustomAction(action.mode)}
                  />
                ))}
              </div>
            )}

            {customActions.length === 0 && !showNewActionForm && (
              <p className="ui-body py-2 text-center text-muted-foreground">{t("actions.noCustom")}</p>
            )}

            {showNewActionForm && (
              <div className="rounded-lg border border-border/40 bg-secondary/20 px-3.5 py-2">
                <div className="divide-y divide-border/20">
                  <SettingRow label={t("actions.new.name.label")} help={{ body: t("actions.new.name.help") }} layout="stacked">
                    {({ controlId }) => (
                      <input
                        id={controlId}
                        type="text"
                        value={newActionName}
                        onChange={(e) => setNewActionName(e.target.value)}
                        placeholder={t("actions.new.name.placeholder")}
                        className={FIELD}
                      />
                    )}
                  </SettingRow>
                  <SettingRow label={t("actions.new.prompt.label")} help={{ body: t("actions.new.prompt.help") }} layout="stacked">
                    {({ controlId }) => (
                      <textarea
                        id={controlId}
                        rows={3}
                        value={newActionPrompt}
                        onChange={(e) => setNewActionPrompt(e.target.value)}
                        placeholder={t("actions.new.prompt.placeholder")}
                        className={`${FIELD} resize-none py-2.5`}
                      />
                    )}
                  </SettingRow>
                </div>
                <div className="flex gap-2 pb-1 pt-2">
                  <Tooltip content={t("actions.new.addTip")}>
                    <Button variant="primary" size="sm" onClick={handleAddCustomAction} disabled={!newActionName.trim() || !newActionPrompt.trim()}>
                      <Plus className="h-3 w-3" aria-hidden />
                      {t("actions.new.add")}
                    </Button>
                  </Tooltip>
                  <Tooltip content={t("actions.new.cancelTip")}>
                    <Button
                      size="sm"
                      onClick={() => {
                        setShowNewActionForm(false);
                        setNewActionName("");
                        setNewActionPrompt("");
                      }}
                    >
                      {t("actions.new.cancel")}
                    </Button>
                  </Tooltip>
                </div>
              </div>
            )}

            {!showNewActionForm && (
              <Tooltip content={t("actions.new.openTip")}>
                <button
                  type="button"
                  onClick={() => setShowNewActionForm(true)}
                  className="ui-focus ui-body mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/50 py-2 font-medium text-muted-foreground outline-none transition-colors duration-150 hover:border-border hover:text-foreground"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  {t("actions.new.open")}
                </button>
              </Tooltip>
            )}
          </div>
        </SettingsSection>
      </AdvancedSection>
    </div>
  );
}

// ─── Action Card ─────────────────────────────────────────

interface ActionCardProps {
  action: ActionConfig;
  description?: string;
  isExpanded: boolean;
  isOverrideExpanded: boolean;
  onToggleExpand: () => void;
  onToggleOverride: () => void;
  onToggleVisible: (visible: boolean) => void;
  onPromptChange: (prompt: string) => void;
  onResetPrompt: (() => void) | undefined;
  onContextToggle: (key: string, value: boolean) => void;
  onOverrideChange: (key: string, value: number | null) => void;
  /** Claude CLI is active: web search, transcript window and temperature don't apply. */
  cliActive: boolean;
  onDelete?: () => void;
}

function ActionCard({
  action,
  description,
  isExpanded,
  isOverrideExpanded,
  onToggleExpand,
  onToggleOverride,
  onToggleVisible,
  onPromptChange,
  onResetPrompt,
  onContextToggle,
  onOverrideChange,
  cliActive,
  onDelete,
}: ActionCardProps) {
  const t = useT("settings-ai");
  const unusedWithCli = t("behavior.cliUnused");
  // The same name as the button in the meeting window, so the two read alike.
  const actionName = liveActionName(action, t);
  const Chevron = isExpanded ? ChevronDown : ChevronRight;
  const OverrideChevron = isOverrideExpanded ? ChevronDown : ChevronRight;

  const windowDisplayMin =
    action.transcriptWindowSeconds !== null ? (action.transcriptWindowSeconds === 0 ? 0 : secsToMin(action.transcriptWindowSeconds)) : null;

  const windowText =
    action.transcriptWindowSeconds === null
      ? t("actions.override.default")
      : action.transcriptWindowSeconds === 0
        ? t("actions.override.all")
        : t("context.transcriptWindow.value", { n: secsToMin(action.transcriptWindowSeconds) });

  const sources: Array<{ key: string; id: string; checked: boolean; unused?: boolean }> = [
    { key: "includeTranscript", id: "transcript", checked: action.includeTranscript },
    { key: "includeRagChunks", id: "ragChunks", checked: action.includeRagChunks },
    { key: "includeCustomInstructions", id: "customInstructions", checked: action.includeCustomInstructions },
    { key: "includeDetectedQuestion", id: "detectedQuestion", checked: action.includeDetectedQuestion },
    { key: "webSearch", id: "webSearch", checked: action.webSearch, unused: cliActive },
  ];

  return (
    <div>
      {/* Header row: name, expand, delete (custom only), visible switch */}
      <div className="px-3.5">
        <SettingRow
          label={actionName}
          description={description ?? action.mode}
          help={{ body: t("actions.row.help"), defaultValue: t("common:on") }}
        >
          <div className="flex items-center gap-2">
            {onDelete && (
              <Tooltip content={t("actions.row.deleteTip")}>
                <IconButton aria-label={t("actions.row.delete", { name: actionName })} onClick={onDelete} className="hover:text-destructive">
                  <Trash2 className="h-3 w-3" aria-hidden />
                </IconButton>
              </Tooltip>
            )}
            <Tooltip content={isExpanded ? t("actions.row.collapseTip") : t("actions.row.expandTip")}>
              <IconButton
                aria-label={isExpanded ? t("actions.row.collapse", { name: actionName }) : t("actions.row.expand", { name: actionName })}
                aria-expanded={isExpanded}
                onClick={onToggleExpand}
              >
                <Chevron className="h-3 w-3" aria-hidden />
              </IconButton>
            </Tooltip>
            <Switch checked={action.visible} onChange={onToggleVisible} aria-label={t("actions.row.visibleLabel", { name: actionName })} />
          </div>
        </SettingRow>
      </div>

      {/* Expanded configuration */}
      {isExpanded && (
        <div className="divide-y divide-border/20 border-t border-border/20 bg-secondary/10 px-3.5 py-1">
          <SettingRow
            label={t("actions.prompt.label")}
            help={{ body: t("actions.prompt.help") }}
            layout="stacked"
          >
            {({ controlId }) => (
              <div>
                <textarea
                  id={controlId}
                  rows={3}
                  value={action.systemPrompt}
                  onChange={(e) => onPromptChange(e.target.value)}
                  className={`${FIELD} resize-none py-2.5`}
                />
                {onResetPrompt && (
                  <div className="mt-1.5 flex justify-end">
                    <Tooltip content={t("actions.prompt.resetTip")}>
                      <button
                        type="button"
                        onClick={onResetPrompt}
                        disabled={action.isDefaultPrompt}
                        className="ui-focus ui-body flex items-center gap-1 font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden />
                        {t("actions.prompt.reset")}
                      </button>
                    </Tooltip>
                  </div>
                )}
              </div>
            )}
          </SettingRow>

          {/* Context sources */}
          {sources.map(({ key, id, checked, unused }) => (
            <SettingRow
              key={key}
              label={t(`actions.sources.${id}.label`)}
              help={{ body: t(`actions.sources.${id}.help`) }}
              disabled={unused}
              disabledReason={unused ? unusedWithCli : undefined}
            >
              <Switch checked={checked} onChange={(v) => onContextToggle(key, v)} disabled={unused} aria-label={t(`actions.sources.${id}.label`)} />
            </SettingRow>
          ))}

          {/* Override defaults */}
          <div className="py-2">
            <Tooltip content={isOverrideExpanded ? t("actions.override.closeTip") : t("actions.override.openTip")}>
              <button
                type="button"
                onClick={onToggleOverride}
                aria-expanded={isOverrideExpanded}
                className="ui-focus ui-body flex items-center gap-1.5 font-medium text-muted-foreground outline-none transition-colors duration-150 hover:text-foreground"
              >
                <OverrideChevron className="h-3 w-3" aria-hidden />
                {t("actions.override.title")}
              </button>
            </Tooltip>
          </div>

          {isOverrideExpanded && (
            <>
              <SettingRow
                label={t("actions.override.window.label")}
                help={{ body: t("actions.override.window.help"), defaultValue: t("actions.override.default") }}
                disabled={cliActive}
                disabledReason={cliActive ? unusedWithCli : undefined}
                layout="stacked"
              >
                {({ controlId }) => (
                  <div>
                    <div className="flex items-center gap-3">
                      <Switch
                        checked={action.transcriptWindowSeconds !== null}
                        disabled={cliActive}
                        onChange={(on) => onOverrideChange("transcriptWindowSeconds", on ? 120 : null)}
                        aria-label={t("actions.override.window.switch")}
                      />
                      {action.transcriptWindowSeconds !== null && (
                        <RangeInput
                          id={controlId}
                          min={0}
                          max={30}
                          step={1}
                          value={windowDisplayMin ?? 2}
                          disabled={cliActive}
                          onChange={(e) => {
                            const min = Number(e.target.value);
                            onOverrideChange("transcriptWindowSeconds", min === 0 ? 0 : minToSecs(min));
                          }}
                          className={RANGE}
                        />
                      )}
                      <span className={VALUE_CHIP}>{windowText}</span>
                    </div>
                    {action.transcriptWindowSeconds !== null && (
                      <div className="ui-body mt-1 flex justify-between pl-11 text-muted-foreground">
                        <span>{t("actions.override.all")}</span>
                        <span>{t("actions.override.window.scaleMax")}</span>
                      </div>
                    )}
                  </div>
                )}
              </SettingRow>

              <SettingRow label={t("actions.override.topK.label")} help={{ body: t("actions.override.topK.help"), defaultValue: t("actions.override.default") }}>
                <div className="flex items-center gap-2">
                  <Switch
                    checked={action.ragTopK !== null}
                    onChange={(on) => onOverrideChange("ragTopK", on ? 5 : null)}
                    aria-label={t("actions.override.topK.switch")}
                  />
                  {action.ragTopK !== null && (
                    <Select
                      label={t("actions.override.topK.select")}
                      value={String(action.ragTopK)}
                      onChange={(v) => onOverrideChange("ragTopK", Number(v))}
                      options={TOP_K_VALUES.map((v) => ({ value: String(v), label: String(v) }))}
                      className="w-20"
                    />
                  )}
                </div>
              </SettingRow>

              <SettingRow
                label={t("actions.override.temperature.label")}
                help={{ body: t("actions.override.temperature.help"), defaultValue: t("actions.override.default") }}
                disabled={cliActive}
                disabledReason={cliActive ? unusedWithCli : undefined}
                layout="stacked"
              >
                {({ controlId }) => (
                  <div className="flex items-center gap-3">
                    <Switch
                      checked={action.temperature !== null}
                      disabled={cliActive}
                      onChange={(on) => onOverrideChange("temperature", on ? 0.3 : null)}
                      aria-label={t("actions.override.temperature.switch")}
                    />
                    {action.temperature !== null && (
                      <RangeInput
                        id={controlId}
                        min={0}
                        max={1}
                        step={0.1}
                        value={action.temperature}
                        aria-valuetext={styleWord(action.temperature, t)}
                        disabled={cliActive}
                        onChange={(e) => onOverrideChange("temperature", Number(e.target.value))}
                        className={RANGE}
                      />
                    )}
                    <span className={VALUE_CHIP}>
                      {action.temperature === null ? t("actions.override.default") : styleWord(action.temperature, t)}
                    </span>
                  </div>
                )}
              </SettingRow>
            </>
          )}
        </div>
      )}
    </div>
  );
}
