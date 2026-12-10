import { OpenAiKeyStep } from "../components/wizard/OpenAiKeyStep";
import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useMeetingStore } from "../stores/meetingStore";
import { useConfigStore } from "../stores/configStore";
import { GeneralSettings } from "./GeneralSettings";
import { AboutSettings } from "./AboutSettings";
import { STTSettings } from "./STTSettings";
import { HotkeySettings } from "./HotkeySettings";
import { MeetingAudioSettings } from "./MeetingAudioSettings";
import { ScenarioSettings } from "./ScenarioSettings";
import { ConfidenceSettings } from "./ConfidenceSettings";
import {
  X,
  Brain,
  Mic,
  Keyboard,
  SlidersHorizontal,
  Info,
  Headphones,
  Wand2,
  ArrowLeft,
  Theater,
  Globe,
  CalendarDays,
} from "lucide-react";
import { ContextStrategySettings } from "./ContextStrategySettings";
import { AIActionsSettings } from "./AIActionsSettings";
import { TranslationSettings } from "./TranslationSettings";
import { Sparkles, BookOpen, NotebookText, Plug } from "lucide-react";
import { LiveNotesSettings } from "./LiveNotesSettings";
import { PersonalSourcesEditor } from "../sources/PersonalSourcesEditor";
import { VocabularySettings } from "./VocabularySettings";
import { OtherAppsSettings } from "./OtherAppsSettings";
import { CalendarSettings } from "./CalendarSettings";
import { AdvancedSection } from "./AdvancedSection";
import { GeminiSwitch } from "./GeminiSwitch";
import { useT } from "../i18n";
import { Tooltip } from "../ui";
import { CONFIDENCE_SECTION_ID, DOCUMENTS_SECTION_ID, NOISE_SECTION_ID, SPEAKERS_CARD_ID, onOpenSettingsTab } from "./settingsNav";
import { PEOPLE_SETTINGS_FALLBACK_TAB, PEOPLE_SETTINGS_TAB } from "./peopleSettings";
import { TruncatedText } from "../ui/TruncatedText";

type SettingsTab = "meeting_audio" | "vocabulary" | "calendar" | "llm" | "stt" | "translation" | "ai_actions" | "scenarios" | "personal_sources" | "live_notes" | "other_apps" | "hotkeys" | "general" | "about";

// ── Tab groups for sidebar: everyday things first, then the services set up once, then the program ──
interface TabItem {
  id: SettingsTab;
  icon: React.ReactNode;
}

interface TabGroup {
  id: "meeting" | "live" | "services" | "program";
  items: TabItem[];
}

const TAB_GROUPS: TabGroup[] = [
  {
    id: "meeting",
    items: [
      { id: "meeting_audio", icon: <Headphones className="h-4 w-4" /> },
      { id: "calendar", icon: <CalendarDays className="h-4 w-4" /> },
      { id: "vocabulary", icon: <BookOpen className="h-4 w-4" /> },
    ],
  },
  {
    id: "live",
    items: [
      { id: "ai_actions", icon: <Sparkles className="h-4 w-4" /> },
      { id: "scenarios", icon: <Theater className="h-4 w-4" /> },
      { id: "live_notes", icon: <NotebookText className="h-4 w-4" /> },
    ],
  },
  {
    id: "services",
    items: [
      { id: "llm", icon: <Brain className="h-4 w-4" /> },
    ],
  },
  {
    id: "program",
    items: [
      { id: "general", icon: <SlidersHorizontal className="h-4 w-4" /> },
      { id: "hotkeys", icon: <Keyboard className="h-4 w-4" /> },
      { id: "about", icon: <Info className="h-4 w-4" /> },
    ],
  },
];

// Flat list for modal tabs (same order)
const ALL_TABS: TabItem[] = TAB_GROUPS.flatMap((g) => g.items);

// Pages that were joined into another one: the old id (used by links elsewhere in the app) opens the page
// that holds it now, scrolled to the part it names.
const MERGED_TABS: Record<string, { tab: SettingsTab; anchor: string }> = {
  speakers: { tab: "meeting_audio", anchor: SPEAKERS_CARD_ID },
  noise_presets: { tab: "meeting_audio", anchor: NOISE_SECTION_ID },
  confidence: { tab: "llm", anchor: CONFIDENCE_SECTION_ID },
  // ARK Shoulder: transcription and translation are ChatGPT's; their old links open the ChatGPT page.
  stt: { tab: "llm", anchor: "" },
  translation: { tab: "llm", anchor: "" },
  context_strategy: { tab: "llm", anchor: DOCUMENTS_SECTION_ID },
};

// The tab to show for a requested id: itself when it exists, the page that holds it now when it was joined
// into another one, the page the People settings are on, else nothing (an unknown tab is ignored, never shown blank).
function tabOrFallback(requested: string | null): SettingsTab | null {
  if (!requested) return null;
  if (ALL_TABS.some((i) => i.id === requested)) return requested as SettingsTab;
  if (MERGED_TABS[requested]) return MERGED_TABS[requested].tab;
  return requested === PEOPLE_SETTINGS_TAB ? (PEOPLE_SETTINGS_FALLBACK_TAB as SettingsTab) : null;
}

// The part of the page an old (joined) tab id stands for, when the caller names none.
function anchorFor(requested: string | null, anchorId?: string): string | undefined {
  return anchorId ?? (requested ? MERGED_TABS[requested]?.anchor : undefined);
}

interface SettingsOverlayProps {
  isModal?: boolean;
}

export function SettingsOverlay({ isModal = false }: SettingsOverlayProps) {
  const t = useT("settings");
  const tw = useT("wizard");
  const tabLabel = (id: SettingsTab) => t(`nav.tabs.${id}`);
  const setSettingsOpen = useMeetingStore((s) => s.setSettingsOpen);
  const setCurrentView = useMeetingStore((s) => s.setCurrentView);
  const previousView = useMeetingStore((s) => s.previousView);
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => tabOrFallback(useMeetingStore.getState().settingsTab) ?? "meeting_audio");
  // The part of the page an old tab id named when Settings opened (e.g. "confidence" is now on Transcription).
  const [initialAnchor] = useState(() => anchorFor(useMeetingStore.getState().settingsTab));
  // The requested tab applies to this opening only.
  useEffect(() => {
    useMeetingStore.setState({ settingsTab: null });
  }, []);
  // The box that scrolls (the content area, or the panel in the small layout). It starts at the top on every tab.
  const scrollRef = useRef<HTMLElement | null>(null);
  // A link can name a card on the tab it opens: it is scrolled into view once the tab is drawn.
  const [anchorRequest, setAnchorRequest] = useState<{ id: string; n: number } | null>(() => (initialAnchor ? { id: initialAnchor, n: 1 } : null));
  // A page can ask for another tab ("Edit vocabulary" on the Deepgram card).
  useEffect(
    () =>
      onOpenSettingsTab((tab, anchorId) => {
        const shown = tabOrFallback(tab);
        if (!shown) return;
        setActiveTab(shown);
        const anchor = anchorFor(tab, anchorId);
        setAnchorRequest((prev) => (anchor ? { id: anchor, n: (prev?.n ?? 0) + 1 } : null));
      }),
    [],
  );
  // Each tab keeps its own place: the scroll box is the same element for all of them, so without this a
  // short tab opens scrolled to where the long one before it was. Then a named card is brought into view.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    box.scrollTop = 0;
    if (anchorRequest) box.querySelector(`[id="${anchorRequest.id}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeTab, anchorRequest]);
  const [isVisible, setIsVisible] = useState(false);
  const backdropRef = useRef<HTMLDivElement>(null);

  // Animate in on mount
  useEffect(() => {
    requestAnimationFrame(() => setIsVisible(true));
  }, []);

  // Close with animation (modal mode)
  const handleCloseModal = useCallback(() => {
    setIsVisible(false);
    setTimeout(() => setSettingsOpen(false), 150);
  }, [setSettingsOpen]);

  // Navigate back to the view settings was opened from
  const handleBack = useCallback(() => {
    setCurrentView(previousView || "launcher");
  }, [setCurrentView, previousView]);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isModal) {
          handleCloseModal();
        } else {
          handleBack();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isModal, handleCloseModal, handleBack]);

  // Close on click outside (modal only)
  const handleBackdropClick = useCallback(
    (e: React.MouseEvent) => {
      if (isModal && e.target === backdropRef.current) {
        handleCloseModal();
      }
    },
    [isModal, handleCloseModal]
  );

  const renderTabContent = () => {
    switch (activeTab) {
      case "meeting_audio":
        return <MeetingAudioSettings />;
      case "vocabulary":
        return <VocabularySettings />;
      case "calendar":
        return <CalendarSettings />;
      case "llm":
        return (
          <div className="flex flex-col gap-6">
            <section className="space-y-3">
              <h2 className="text-lg font-semibold text-foreground">{tw("openai.title")}</h2>
              <p className="text-sm text-muted-foreground">{tw("openai.intro")}</p>
              <OpenAiKeyStep bare />
            </section>
            <AdvancedSection
              id={DOCUMENTS_SECTION_ID}
              title={t("documents.title")}
              description={t("documents.description")}
              forceOpen={anchorRequest?.id === DOCUMENTS_SECTION_ID}
            >
              <ContextStrategySettings />
            </AdvancedSection>
            <AdvancedSection id="gemini" title={tw("gemini.title")} description={tw("gemini.description")}>
              <GeminiSwitch />
            </AdvancedSection>
          </div>
        );
      case "ai_actions":
        return <AIActionsSettings />;
      case "personal_sources":
        return <PersonalSourcesEditor variant="full" />;
      case "live_notes":
        return <LiveNotesSettings />;
      case "other_apps":
        return <OtherAppsSettings />;
      case "scenarios":
        return <ScenarioSettings />;
      case "stt":
        return (
          <STTSettings
            beforeAdvanced={
              <div id={CONFIDENCE_SECTION_ID}>
                <ConfidenceSettings forceOpen={anchorRequest?.id === CONFIDENCE_SECTION_ID} />
              </div>
            }
          />
        );
      case "translation":
        return <TranslationSettings />;
      case "hotkeys":
        return <HotkeySettings />;
      case "general":
        return <GeneralSettings />;
      case "about":
        return <AboutSettings />;
    }
  };

  const handleRunWizard = useCallback(() => {
    if (isModal) {
      handleCloseModal();
      setTimeout(() => {
        useConfigStore.getState().setFirstRunCompleted(false);
      }, 200);
    } else {
      useConfigStore.getState().setFirstRunCompleted(false);
      setCurrentView("wizard");
    }
  }, [isModal, handleCloseModal, setCurrentView]);

  const currentTabLabel = tabLabel(activeTab);
  const currentTabIntro = t(`nav.intros.${activeTab}`);

  // Every page has the same width and margin.
  const contentMaxW = "max-w-3xl";

  // ─── Modal mode: render as overlay dialog ───
  if (isModal) {
    return (
      <div
        ref={backdropRef}
        onClick={handleBackdropClick}
        className={`fixed inset-0 z-50 flex items-center justify-center transition-all duration-150 ${
          isVisible
            ? "bg-background/70"
            : "bg-background/0"
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("nav.title")}
          className={`w-[640px] max-w-[calc(100%-1rem)] max-h-[min(520px,calc(100%-1rem))] flex flex-col rounded-xl border border-border/40 bg-card shadow-2xl shadow-black/20 transition-all duration-200 ${
            isVisible
              ? "opacity-100 scale-100 translate-y-0"
              : "opacity-0 scale-[0.97] translate-y-3"
          }`}
          style={{ transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)" }}
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-border/30 px-5 py-3.5">
            <h2 className="text-base font-semibold text-foreground">{t("nav.title")}</h2>
            <div className="flex items-center gap-1">
              <Tooltip content={t("nav.wizardHelp")}>
                <button
                  onClick={handleRunWizard}
                  className="ui-focus rounded-lg p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label={t("nav.wizardAria")}
                >
                  <Wand2 className="h-4 w-4" />
                </button>
              </Tooltip>
              <Tooltip content={t("nav.closeHelp")}>
                <button
                  onClick={handleCloseModal}
                  className="ui-focus rounded-lg p-1.5 text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground cursor-pointer"
                  aria-label={t("nav.closeAria")}
                >
                  <X className="h-4 w-4" />
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Tab Navigation (horizontal, uses flat list) */}
          <div className="flex shrink-0 border-b border-border/30 px-2 overflow-x-auto" role="tablist" aria-label={t("nav.navLabel")}>
            {ALL_TABS.map((tab) => (
              <Tooltip key={tab.id} content={<><strong className="block">{tabLabel(tab.id)}</strong>{t(`nav.intros.${tab.id}`)}</>}>
                <button
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`ui-focus relative flex items-center gap-1.5 px-3 py-2.5 text-sm whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                    activeTab === tab.id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {/* Animated active underline */}
                  <div className={`absolute bottom-0 left-1 right-1 h-[2px] rounded-full bg-primary transition-all duration-200 ${
                    activeTab === tab.id ? "opacity-100 scale-x-100" : "opacity-0 scale-x-0"
                  }`} />
                  {tab.icon}
                  {tabLabel(tab.id)}
                </button>
              </Tooltip>
            ))}
          </div>

          {/* Tab Content */}
          <div ref={scrollRef as React.RefObject<HTMLDivElement>} className="flex-1 overflow-y-auto p-5" role="tabpanel">
            <div key={activeTab} className="settings-content-enter">{renderTabContent()}</div>
          </div>
        </div>
      </div>
    );
  }

  // ─── Full-page mode: sidebar + content ───
  return (
    <div className="flex h-full w-full bg-background">
      {/* Sidebar */}
      <aside className="flex h-full min-h-0 w-64 shrink-0 flex-col border-r border-border/30 bg-card/50">
        {/* Back Button */}
        <div className="flex shrink-0 items-center gap-3 border-b border-border/20 px-4 py-4">
          <Tooltip content={t("nav.backHelp")}>
            <button
              onClick={handleBack}
              className="ui-focus flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              aria-label={t("nav.backAria")}
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{t("nav.back")}</span>
            </button>
          </Tooltip>
        </div>

        {/* Grouped Navigation */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-3" role="tablist" aria-label={t("nav.navLabel")}>
          {TAB_GROUPS.map((group, gi) => (
            <div key={group.id} className={gi > 0 ? "mt-6" : ""}>
              {/* Group label */}
              <div className="mb-1.5 px-3 flex items-center gap-2">
                <TruncatedText text={t(`nav.groups.${group.id}`)} className="min-w-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground" />
                <div className="flex-1 h-px bg-border/30" />
              </div>

              {/* Group items */}
              <div className="space-y-0.5">
                {group.items.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <Tooltip key={tab.id} content={<><strong className="block">{tabLabel(tab.id)}</strong>{t(`nav.intros.${tab.id}`)}</>}>
                    <button
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`ui-focus group relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-all duration-150 cursor-pointer ${
                        isActive
                          ? "bg-primary/10 text-primary"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                    >
                      {/* Active indicator bar — CSS transition instead of mount/unmount */}
                      <div className={`absolute left-0 top-1/2 -translate-y-1/2 rounded-r-full bg-primary transition-all duration-200 ease-out ${
                        isActive ? "h-5 w-[3px] opacity-100" : "h-0 w-[3px] opacity-0"
                      }`} />
                      <span className={`shrink-0 transition-colors duration-150 ${
                        isActive ? "text-primary" : "text-muted-foreground/70 group-hover:text-foreground/70"
                      }`}>
                        {tab.icon}
                      </span>
                      <TruncatedText text={tabLabel(tab.id)} className="min-w-0" />
                    </button>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom: Wizard re-run */}
        <div className="shrink-0 border-t border-border/20 px-3 py-2">
          <Tooltip content={t("nav.wizardHelp")}>
            <button
              onClick={handleRunWizard}
              className="ui-focus flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground cursor-pointer"
              aria-label={t("nav.wizardAria")}
            >
              <Wand2 className="h-4 w-4 shrink-0" />
              <TruncatedText text={t("nav.wizard")} className="min-w-0 text-left" />
            </button>
          </Tooltip>
        </div>
      </aside>

      {/* Content Area */}
      <main ref={scrollRef as React.RefObject<HTMLElement>} className="flex-1 overflow-y-auto" role="tabpanel">
        <div className={`mx-auto ${contentMaxW} px-8 py-8`}>
          {/* Section Heading */}
          <div className="mb-8">
            <h1 className="text-xl font-semibold text-foreground">{currentTabLabel}</h1>
            <p className="ui-body mt-1 text-muted-foreground">{currentTabIntro}</p>
            <div className="mt-2.5 flex items-center gap-2">
              <div className="h-[2px] w-8 rounded-full bg-primary/70" />
              <div className="h-px flex-1 bg-border/20" />
            </div>
          </div>

          {/* Tab Content — animate on tab switch */}
          <div key={activeTab} className="settings-content-enter">{renderTabContent()}</div>
        </div>
      </main>
    </div>
  );
}
