import { useState, useEffect, useCallback, useRef } from "react";
import { useConfigStore } from "../../stores/configStore";
import { useAgentStore } from "../../stores/agentStore";
import { showToast } from "../../stores/toastStore";
import {
  listModels,
  storeApiKey,
  testLLMConnection,
  openCliLoginTerminal,
} from "../../lib/ipc";
import {
  codexApiKeyNote,
  apiBilledNoteFor,
  isApiBilled,
  isApiKeyLogin,
  isOutdated,
  needsReleaseLine,
  releaseLineOf,
  outdatedLine,
  outdatedNote,
} from "../../lib/agentUsage";
import {
  CLI_AGENTS,
  agentNeedsModel,
  cliAgentInfo,
  isCliAgent,
  opencodeModelLabel,
  opencodeProviderGroups,
} from "../../lib/cliAgents";
import { ProviderLogo } from "../icons/ProviderLogos";
import { useT } from "../../i18n";
import { useSecretStore } from "../../lib/secretStore";
import { HelpTip, Tooltip } from "../../ui";
import { ChatGptPlanCard } from "../../settings/ChatGptPlanCard";
import { pickChatGptModel } from "../../lib/chatgptModel";
import type { LLMProviderType, ModelInfo } from "../../lib/types";
import {
  Server,
  Cloud,
  CheckCircle,
  XCircle,
  Loader2,
  Eye,
  EyeOff,
  Sparkles,
  Zap,
  Brain,
  RefreshCw,
  Terminal,
  ChevronDown,
} from "lucide-react";

interface LLMSetupStepProps {
  ollamaRunning: boolean;
  ollamaModels: string[];
  lmStudioRunning: boolean;
  lmStudioModels: string[];
  /** Tells the wizard whether an AI is connected, so its footer can say "Next" or "I'll do it later". */
  onReadyChange?: (ready: boolean) => void;
}

type ConnectionStatus = "idle" | "testing" | "success" | "error";

interface ProviderCard {
  type: LLMProviderType;
  label: string;
  icon: React.ReactNode;
  recommended?: boolean;
  requiresKey: boolean;
}

const CLOUD_PROVIDERS: ProviderCard[] = [
  {
    type: "anthropic",
    label: "Anthropic",
    icon: <Brain className="h-5 w-5" />,
    requiresKey: true,
  },
  {
    type: "openai",
    label: "OpenAI",
    icon: <Sparkles className="h-5 w-5" />,
    requiresKey: true,
  },
  {
    type: "grok",
    label: "xAI Grok",
    icon: <Cloud className="h-5 w-5" />,
    requiresKey: true,
  },
  {
    type: "groq",
    label: "Groq",
    icon: <Zap className="h-5 w-5" />,
    requiresKey: true,
  },
];

export function LLMSetupStep({
  ollamaRunning,
  ollamaModels,
  lmStudioRunning,
  lmStudioModels,
  onReadyChange,
}: LLMSetupStepProps) {
  const t = useT("wizard");
  const secretStore = useSecretStore();
  const llmProvider = useConfigStore((s) => s.llmProvider);
  const llmModel = useConfigStore((s) => s.llmModel);
  const activateLLMProvider = useConfigStore((s) => s.activateLLMProvider);

  const hasLocalLLM = ollamaRunning || lmStudioRunning;

  // CLI agents on this PC (Claude Code, Antigravity, Codex, OpenCode): offered as providers once detected.
  const agentStatuses = useAgentStore((s) => s.statuses);
  const agentChecking = useAgentStore((s) => s.checking);
  const refreshAgentStatus = useAgentStore((s) => s.refreshStatus);
  // ARK Shoulder: external CLI agents (Claude Code, Codex, Antigravity, OpenCode) are never detected nor started.
  const installedAgents = CLI_AGENTS.filter(() => false);

  // The main way, already chosen: the person's own ChatGPT account. Everything else is under "Other options".
  const [selectedProvider, setSelectedProvider] = useState<LLMProviderType>("chatgpt_plan");
  /** Is the ChatGPT plan connected (null: not known yet). */
  const [planSignedIn, setPlanSignedIn] = useState<boolean | null>(null);
  /** Another AI was made the one in use from "Other options" on this visit. */
  const [activatedOther, setActivatedOther] = useState(false);
  // Signed in is not enough: ChatGPT has to be the AI in use, with a model. Otherwise the step is not done.
  const planInUse = planSignedIn === true && llmProvider === "chatgpt_plan" && !!llmModel;
  /** The sign-in worked but ChatGPT could not be made the AI in use: said on the card, with "Try again". */
  const [planFailed, setPlanFailed] = useState(false);
  const planBusy = useRef(false);
  const planTried = useRef(false);
  const ready = planInUse || activatedOther;
  useEffect(() => {
    onReadyChange?.(ready);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const [selectedModel, setSelectedModel] = useState(llmModel || "");
  const [apiKey, setApiKeyValue] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("idle");
  const [connectionMessage, setConnectionMessage] = useState("");
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  /** "Other services and API key": closed at first; a choice made in there keeps it open. */
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Auto-load models for local providers
  useEffect(() => {
    if (selectedProvider === "ollama" && ollamaRunning) {
      handleLoadModels();
    } else if (selectedProvider === "lm_studio" && lmStudioRunning) {
      handleLoadModels();
    }
  }, [selectedProvider]); // eslint-disable-line react-hooks/exhaustive-deps

  const requiresApiKey = ["openai", "anthropic", "groq", "gemini", "openrouter", "grok"].includes(
    selectedProvider
  );
  const isCliProvider = isCliAgent(selectedProvider);
  // A provider that needs a key (or a sign-in in a terminal) lives under "Other services": choosing one opens it.
  const showAdvanced = advancedOpen;
  const agent = isCliAgent(selectedProvider) ? cliAgentInfo(selectedProvider) : null;
  const agentStatus = isCliAgent(selectedProvider) ? agentStatuses[selectedProvider] : undefined;
  // A Claude that is too old can't start, whatever its login says.
  const agentOutdated = isOutdated(agentStatus);
  const agentLoggedIn = !!agentStatus?.auth?.logged_in && !agentOutdated;
  // OpenCode runs only a model the user picked: signed in is not ready until each tier has one.
  const agentConfigs = useConfigStore((s) => s.cliAgentConfigs);
  const agentCatalogs = useConfigStore((s) => s.cliAgentModels);
  const setCliAgentConfig = useConfigStore((s) => s.setCliAgentConfig);
  // The models of a signed-in OpenCode are listed on demand: the catalog is only filled at startup
  // (when it was signed in then), or by a check. Asked once per visit; "Check again" asks again.
  const refreshAgentModels = useAgentStore((s) => s.refreshModels);
  const agentModelsLoading = useAgentStore((s) => (isCliAgent(selectedProvider) ? !!s.modelsRefreshing[selectedProvider] : false));
  const [modelsAsked, setModelsAsked] = useState<Partial<Record<LLMProviderType, boolean>>>({});
  const agentCatalogEmpty = isCliAgent(selectedProvider) && (agentCatalogs[selectedProvider] ?? []).length === 0;
  useEffect(() => {
    if (selectedProvider !== "opencode_cli" || !agentLoggedIn || !agentCatalogEmpty || agentModelsLoading) return;
    if (modelsAsked[selectedProvider]) return;
    setModelsAsked((asked) => ({ ...asked, [selectedProvider]: true }));
    void refreshAgentModels(selectedProvider);
  }, [selectedProvider, agentLoggedIn, agentCatalogEmpty, agentModelsLoading, modelsAsked, refreshAgentModels]);
  const agentNeedsPick =
    isCliAgent(selectedProvider) && agentNeedsModel(selectedProvider, agentConfigs[selectedProvider], agentCatalogs[selectedProvider]);
  const agentChecked = isCliAgent(selectedProvider) && !!agentChecking[selectedProvider];

  // A CLI agent has no model to pick (Fast / Deep come from its settings); the
  // backend still needs one, so the Fast model fills the slot.
  async function handleUseAgent() {
    if (!isCliAgent(selectedProvider)) return;
    try {
      await activateLLMProvider(selectedProvider);
      setActivatedOther(true);
    } catch (err) {
      setConnectionStatus("error");
      setConnectionMessage(err instanceof Error ? err.message : t("llm.agent.switchFailed", { name: cliAgentInfo(selectedProvider).name }));
    }
  }

  const buildProviderConfig = useCallback(() => {
    const config: Record<string, unknown> = {
      provider_type: selectedProvider,
    };
    if (apiKey) config.api_key = apiKey;
    return JSON.stringify(config);
  }, [selectedProvider, apiKey]);

  async function handleProviderSelect(provider: LLMProviderType) {
    setSelectedProvider(provider);
    if (CLOUD_PROVIDERS.some((p) => p.type === provider) || isCliAgent(provider)) setAdvancedOpen(true);
    setSelectedModel("");
    setModels([]);
    setConnectionStatus("idle");
    setConnectionMessage("");
  }

  // After "Accedi con ChatGPT": use the plan with its best model right away, so the
  // step is finished without a choice; the list stays there to change it.
  async function handleChatGptConnected() {
    if (planBusy.current) return;
    planBusy.current = true;
    planTried.current = true;
    setPlanFailed(false);
    await handleProviderSelect("chatgpt_plan");
    setModelsLoading(true);
    try {
      const list = await listModels(JSON.stringify({ provider_type: "chatgpt_plan" }));
      setModels(list);
      const best = pickChatGptModel(list);
      if (best) {
        setSelectedModel(best);
        await activateLLMProvider("chatgpt_plan", {
          model: best,
          providerConfig: JSON.stringify({ provider_type: "chatgpt_plan" }),
        });
      } else {
        // Nothing to use in the account's list: ChatGPT is not the AI in use, so the step must not say "done".
        setPlanFailed(true);
      }
    } catch (err) {
      console.warn("[LLMSetupStep] ChatGPT could not be made the AI in use:", err);
      setPlanFailed(true);
    } finally {
      planBusy.current = false;
      setModelsLoading(false);
    }
  }

  // The step opens with the account already connected but not in use (a sign-in whose last part failed,
  // or the app was closed in between): finish it once, without asking. Not after another AI was chosen here.
  useEffect(() => {
    if (planSignedIn !== true || planInUse || activatedOther || planTried.current) return;
    void handleChatGptConnected();
  }, [planSignedIn, planInUse, activatedOther]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleLoadModels() {
    setModelsLoading(true);
    setModels([]);
    try {
      if (apiKey) {
        await storeApiKey(selectedProvider, apiKey).catch(() => {});
      }
      const configJson = buildProviderConfig();
      const modelList = await listModels(configJson);
      setModels(modelList);
    } catch (err) {
      console.warn("[LLMSetupStep] Failed to load models:", err);
    } finally {
      setModelsLoading(false);
    }
  }

  async function handleTestConnection() {
    setConnectionStatus("testing");
    setConnectionMessage("");
    try {
      if (apiKey) {
        await storeApiKey(selectedProvider, apiKey).catch(() => {});
      }
      const configJson = buildProviderConfig();
      const success = await testLLMConnection(configJson);
      if (success) {
        setConnectionStatus("success");
        setConnectionMessage(t("llm.connected"));
      } else {
        setConnectionStatus("error");
        setConnectionMessage(t("llm.connectionFailed"));
      }
    } catch (err) {
      setConnectionStatus("error");
      setConnectionMessage(
        err instanceof Error ? err.message : t("llm.connectionFailed")
      );
    }
  }

  async function handleModelSelect(modelId: string) {
    setSelectedModel(modelId);
    try {
      // Choosing a model is the explicit confirm: activate the provider now.
      await activateLLMProvider(selectedProvider, { model: modelId, providerConfig: buildProviderConfig() });
      if (modelId && selectedProvider !== "chatgpt_plan") setActivatedOther(true);
    } catch (err) {
      setConnectionStatus("error");
      setConnectionMessage(err instanceof Error ? err.message : t("llm.switchFailed"));
    }
  }

  async function handleSaveApiKey() {
    if (!apiKey) return;
    try {
      await storeApiKey(selectedProvider, apiKey);
    } catch {
      // Silently handle
    }
  }

  return (
    <div className="flex flex-col items-center">
      <div className="mb-8 text-center">
        <Brain className="mx-auto mb-4 h-8 w-8 text-primary" aria-hidden="true" />
        <h2 className="text-2xl font-bold text-foreground">{t("llm.title")}</h2>
        <p className="mt-2 text-base text-muted-foreground leading-relaxed">{t("llm.intro")}</p>
      </div>

      <div className="w-full max-w-lg space-y-6">
        {/* ARK Shoulder: "Accedi con ChatGPT", the user's own plan: the first and easiest way */}
        <ChatGptPlanCard plain onConnected={() => void handleChatGptConnected()} onStatus={setPlanSignedIn} />

        {/* Connected: say that this step is done and what to press. */}
        {planInUse && (
          <p role="status" className="flex items-start gap-2.5 rounded-xl border border-success/30 bg-success/5 px-5 py-3.5 text-sm leading-relaxed text-foreground">
            <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span>
              <span className="font-semibold">{t("llm.doneTitle")}</span> {t("llm.doneBody")}
            </span>
          </p>
        )}

        {/* Signed in, but ChatGPT is not the AI in use yet: say what is happening, or what went wrong and what to press. */}
        {planSignedIn && !planInUse && !activatedOther && (planFailed ? (
          <div role="alert" className="rounded-xl border border-warning/40 px-5 py-3.5 text-sm leading-relaxed text-foreground">
            <p>
              <span className="font-semibold">{t("llm.planFailedTitle")}</span> {t("llm.planFailedBody")}
            </p>
            <button
              type="button"
              onClick={() => void handleChatGptConnected()}
              className="ui-focus mt-3 inline-flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground shadow-sm outline-none transition-all hover:bg-primary/90"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t("llm.planRetry")}
            </button>
          </div>
        ) : modelsLoading ? (
          <p role="status" className="flex items-center gap-2.5 rounded-xl border border-border px-5 py-3.5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            {t("llm.planPreparing")}
          </p>
        ) : null)}

        {/* Other services (an API key, a paid account): closed at first, opened by a choice that needs them. */}
        <div className="rounded-xl border border-border">
          <Tooltip content={t("llm.advancedHelp")}>
            <button
              type="button"
              onClick={() => setAdvancedOpen((o) => !o)}
              aria-expanded={showAdvanced}
              aria-controls="wizard-llm-advanced"
              aria-describedby="wizard-llm-advanced-hint"
              className="ui-focus flex w-full items-center justify-between gap-3 rounded-xl px-5 py-3.5 text-left outline-none hover:bg-accent/40"
            >
              <span>
                <span className="block text-sm font-semibold text-foreground">{t("llm.advanced")}</span>
                <span id="wizard-llm-advanced-hint" aria-hidden="true" className="block text-sm text-muted-foreground">{t("llm.advancedHint")}</span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${showAdvanced ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          </Tooltip>
          {showAdvanced && (
        <div id="wizard-llm-advanced" className="space-y-6 border-t border-border px-5 py-5">
        {/* The assistant on this PC: one plain name; the program behind it is in its help. */}
        {hasLocalLLM && (
          <div className="space-y-2">
            <p className="text-sm font-semibold text-foreground">
              {t("llm.localProviders")}
            </p>
            <div className="grid gap-2">
              {ollamaRunning && (
                <ProviderButton
                  label={t("llm.localName")}
                  description={lmStudioRunning ? t("llm.localDescNamed", { app: "Ollama" }) : t("llm.localDesc")}
                  icon={<Server className="h-5 w-5" />}
                  selected={selectedProvider === "ollama"}
                  help={t("llm.help.ollama", { n: ollamaModels.length })}
                  onClick={() => handleProviderSelect("ollama")}
                />
              )}
              {lmStudioRunning && (
                <ProviderButton
                  label={t("llm.localName")}
                  description={ollamaRunning ? t("llm.localDescNamed", { app: "LM Studio" }) : t("llm.localDesc")}
                  icon={<Server className="h-5 w-5" />}
                  selected={selectedProvider === "lm_studio"}
                  help={t("llm.help.lm_studio", { n: lmStudioModels.length })}
                  onClick={() => handleProviderSelect("lm_studio")}
                />
              )}
            </div>
          </div>
        )}

        {/* Subscription (local CLI): the agents found on this PC (never in ARK Shoulder) */}
        {installedAgents.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {installedAgents.every((a) => a.id === "opencode_cli") ? t("llm.sectionOwnAccounts") : t("llm.sectionSubscription")}{" "}
              <span className="ml-1 normal-case tracking-normal text-warning">{t("llm.beta")}</span>
            </p>
            {installedAgents.map((a) => {
              const st = agentStatuses[a.id];
              return (
                <ProviderButton
                  key={a.id}
                  label={a.name}
                  description={
                    isOutdated(st)
                      ? needsReleaseLine(st, a.id)
                        ? t("llm.agent.outdatedInstall", { line: outdatedLine(st, a.id), release: releaseLineOf(st)?.replace(/\.x$/, "") })
                        : t("llm.agent.outdatedUpdate", { line: outdatedLine(st, a.id) })
                      : st?.auth?.logged_in
                        ? a.id === "opencode_cli"
                          ? t("llm.agent.loggedInOpencode")
                          : st.auth.email
                            ? t("llm.agent.loggedInEmail", { name: a.name, email: st.auth.email })
                            : t("llm.agent.loggedIn", { name: a.name })
                        : t("llm.agent.foundLogIn", { name: a.id === "claude_cli" ? "Claude Code" : a.name })
                  }
                  icon={<ProviderLogo id={a.logo} className="h-5 w-5" />}
                  selected={selectedProvider === a.id}
                  help={t("llm.help.agent", { name: a.name })}
                  onClick={() => handleProviderSelect(a.id)}
                />
              );
            })}
          </div>
        )}

        {agent && (
          <div className="space-y-3 rounded-xl border border-border/30 bg-secondary/20 px-5 py-4">
            <p className="text-xs text-muted-foreground">
              {agent.id === "opencode_cli" ? t("llm.agent.noteOpencode") : t("llm.agent.note", { name: agent.name })}
            </p>
            {agentOutdated && (
              <p className="text-xs font-medium text-warning">
                {needsReleaseLine(agentStatus, agent.id)
                  ? outdatedNote(agentStatus, agent.id)
                  : t("models:agentChip.note.outdated", { line: outdatedLine(agentStatus, agent.id), note: outdatedNote(agentStatus, agent.id) })}
              </p>
            )}
            {isApiBilled(agentStatus) && !agentOutdated && (
              <p className="text-xs font-medium text-warning">{apiBilledNoteFor(agent.name)}</p>
            )}
            {isApiKeyLogin(agentStatus) && (
              <p className="text-xs font-medium text-warning">{codexApiKeyNote()}</p>
            )}
            {agentLoggedIn && agentNeedsPick ? (
              <div className="space-y-2" data-testid="agent-pick-model">
                <p className="text-xs font-medium text-warning">
                  {t("llm.agent.pickTiers")}
                </p>
                {agentCatalogEmpty && (agentModelsLoading || !modelsAsked[agent.id]) ? (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t("llm.agent.loadingModels")}
                  </p>
                ) : agentCatalogEmpty ? (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      {t("llm.agent.noModels", { hint: t(`settings-cli:agents.${agent.id}.loginHint`) })}
                    </p>
                    <div data-help-row="" className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        await refreshAgentStatus(agent.id, { refresh: true });
                        void refreshAgentModels(agent.id);
                      }}
                      disabled={agentChecked || agentModelsLoading}
                      className="inline-flex items-center gap-2 rounded-xl border border-border/40 bg-background px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {agentChecked || agentModelsLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                      {t("llm.checkAgain")}
                    </button>
                    <HelpTip label={t("llm.checkAgain")} body={t("llm.checkAgainHelp", { name: agent.name })} />
                    </div>
                  </div>
                ) : (
                  (["fast_model", "deep_model"] as const).map((tier) => {
                    const config = agentConfigs[agent.id];
                    const groups = opencodeProviderGroups(agentCatalogs[agent.id] ?? []);
                    return (
                      <div key={tier} data-help-row="" className="flex items-center gap-3 text-xs text-muted-foreground">
                        <label htmlFor={"wizard-llm-" + tier} className="w-20 shrink-0">{tier === "fast_model" ? t("llm.fastModel") : t("llm.deepModel")}</label>
                        <select
                          id={"wizard-llm-" + tier}
                          value={config?.[tier] ?? ""}
                          onChange={(e) => setCliAgentConfig(agent.id, { ...config, [tier]: e.target.value })}
                          className="min-w-0 flex-1 rounded-lg border border-border/40 bg-background px-2 py-1.5 text-xs text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
                        >
                          <option value="" disabled>
                            {t("llm.pickModel")}
                          </option>
                          {groups.map((g) => (
                            <optgroup key={g.id} label={g.perUse ? t("settings-cli:models.perUseGroup", { label: g.label }) : g.label}>
                              {g.models.map((m) => (
                                <option key={m.value} value={m.value}>
                                  {opencodeModelLabel(m)}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                        <HelpTip label={tier === "fast_model" ? t("llm.fastModel") : t("llm.deepModel")} body={tier === "fast_model" ? t("llm.fastModelHelp") : t("llm.deepModelHelp")} />
                      </div>
                    );
                  })
                )}
              </div>
            ) : agentLoggedIn ? (
              <div className="flex flex-wrap items-center gap-3">
                <div data-help-row="" className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleUseAgent}
                  className="inline-flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                >
                  <CheckCircle className="h-3.5 w-3.5" />
                  {t("llm.useAgent", { name: agent.name })}
                </button>
                <HelpTip label={t("llm.useAgent", { name: agent.name })} body={t("llm.useAgentHelp", { name: agent.name })} />
                </div>
                {llmProvider === agent.id && (
                  <span className="flex items-center gap-1 text-xs text-success">
                    <CheckCircle className="h-3 w-3" />
                    {t("llm.agent.isYourProvider", { name: agent.name })}
                  </span>
                )}
                {connectionStatus === "error" && (
                  <span className="flex items-center gap-1 text-xs text-destructive">
                    <XCircle className="h-3 w-3" />
                    {connectionMessage}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                {!agentOutdated && (
                  <div data-help-row="" className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCliLoginTerminal(agent.id).catch((e) =>
                        showToast(t("settings-cli:login.openFailed", { message: e instanceof Error ? e.message : String(e) }), "error")
                      )
                    }
                    className="inline-flex items-center gap-2 rounded-xl border border-border/40 bg-background px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    {t("llm.openTerminal")}
                  </button>
                  <HelpTip label={t("llm.openTerminal")} body={t("llm.openTerminalHelp", { name: agent.name })} />
                  </div>
                )}
                <div data-help-row="" className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => refreshAgentStatus(agent.id, { refresh: true })}
                  disabled={agentChecked}
                  className="inline-flex items-center gap-2 rounded-xl border border-border/40 bg-background px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {agentChecked ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                  {t("llm.checkAgain")}
                </button>
                <HelpTip label={t("llm.checkAgain")} body={t("llm.checkAgainHelp", { name: agent.name })} />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Cloud Provider Cards */}
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground">
            {t("llm.cloudProviders")}
          </p>
          <div className="grid gap-2">
            {CLOUD_PROVIDERS.map((p) => (
              <ProviderButton
                key={p.type}
                label={p.label}
                description={t(`llm.cloud.${p.type}`)}
                icon={p.icon}
                selected={selectedProvider === p.type}
                recommended={!hasLocalLLM && p.recommended}
                help={t("llm.help." + p.type)}
                onClick={() => handleProviderSelect(p.type)}
              />
            ))}
          </div>
        </div>

        {/* API Key Input */}
        {requiresApiKey && (
          <div data-help-row="" className="space-y-2">
            <div className="flex items-center gap-2">
              <label htmlFor="wizard-llm-key" className="text-sm font-medium text-foreground">
                {t("llm.apiKey")}
              </label>
              <HelpTip label={t("llm.apiKey")} body={t("llm.apiKeyHelp", secretStore)} />
            </div>
            <div className="relative">
              <input
                id="wizard-llm-key"
                type={showApiKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKeyValue(e.target.value)}
                onBlur={handleSaveApiKey}
                placeholder={t("llm.apiKeyPlaceholder", { provider: CLOUD_PROVIDERS.find((p) => p.type === selectedProvider)?.label ?? selectedProvider })}
                className="w-full rounded-xl border border-border/40 bg-background px-4 py-3 pr-11 text-sm text-foreground placeholder:text-muted-foreground/50 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
              />
              <button
                onClick={() => setShowApiKey(!showApiKey)}
                type="button"
                aria-label={showApiKey ? t("llm.hideKey") : t("llm.showKey")}
                aria-pressed={showApiKey}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
              >
                {showApiKey ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("llm.keyStored", secretStore)}
            </p>
          </div>
        )}

        {/* Test Connection & Load Models */}
        {!isCliProvider && (
          <div className="flex flex-wrap items-center gap-3">
            <div data-help-row="" className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={
                connectionStatus === "testing" ||
                (requiresApiKey && !apiKey)
              }
              className="inline-flex items-center gap-2 rounded-xl border border-border/40 bg-background px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {connectionStatus === "testing" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              {t("llm.test")}
            </button>
            <HelpTip label={t("llm.test")} body={t("llm.testHelp")} />
            </div>
            <div data-help-row="" className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleLoadModels}
              disabled={modelsLoading || (requiresApiKey && !apiKey)}
              className="inline-flex items-center gap-2 rounded-xl border border-border/40 bg-background px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {modelsLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              {t("llm.loadModels")}
            </button>
            <HelpTip label={t("llm.loadModels")} body={t("llm.loadModelsHelp")} />
            </div>
            {connectionStatus === "success" && (
              <span className="flex items-center gap-1 text-xs text-success">
                <CheckCircle className="h-3 w-3" />
                {connectionMessage}
              </span>
            )}
            {connectionStatus === "error" && (
              <span className="flex items-center gap-1 text-xs text-destructive">
                <XCircle className="h-3 w-3" />
                {connectionMessage}
              </span>
            )}
          </div>
        )}
        {/* Model Selection */}
        {!isCliProvider && models.length > 0 && (
          <div data-help-row="" className="space-y-2">
            <div className="flex items-center gap-2">
              <label htmlFor="wizard-llm-model" className="text-sm font-medium text-foreground">
                {t("llm.selectModel")}
              </label>
              <HelpTip label={t("llm.selectModel")} body={t("llm.selectModelHelp")} />
            </div>
            <select
              id="wizard-llm-model"
              value={selectedModel}
              onChange={(e) => handleModelSelect(e.target.value)}
              className="w-full rounded-xl border border-border/40 bg-background px-4 py-3 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/20"
            >
              <option value="">{t("llm.chooseModel")}</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <p className="text-sm text-muted-foreground">{t("llm.selectModelHint")}</p>
          </div>
        )}
        </div>
          )}
        </div>

      </div>
    </div>
  );
}

function ProviderButton({
  label,
  description,
  icon,
  selected,
  recommended,
  help,
  onClick,
}: {
  label: string;
  description: string;
  icon: React.ReactNode;
  selected: boolean;
  recommended?: boolean;
  help: string;
  onClick: () => void;
}) {
  const t = useT("wizard");
  return (
    <div data-help-row="" className="flex items-center gap-1.5">
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`ui-focus relative flex min-w-0 flex-1 items-center gap-4 rounded-xl border px-5 py-4 text-left outline-none transition-all duration-150 ${
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary/20 shadow-sm"
          : "border-border/40 hover:border-border/60 hover:bg-accent/20"
      }`}
    >
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
          selected
            ? "bg-primary/10 text-primary"
            : "bg-secondary/40 text-muted-foreground"
        }`}
      >
        {icon}
      </div>
      <div className="flex-1">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {/* "Chosen" is said in words (a check alone read as "recommended"); "Recommended" is a quiet grey note. */}
      {selected ? (
        <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-foreground">
          <CheckCircle className="h-4 w-4 text-primary" aria-hidden="true" />
          {recommended ? t("llm.chosenRecommended") : t("llm.chosen")}
        </span>
      ) : (
        recommended && (
          <span className="shrink-0 rounded-md border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {t("llm.recommended")}
          </span>
        )
      )}
    </button>
    <HelpTip label={label} body={help} />
    </div>
  );
}
