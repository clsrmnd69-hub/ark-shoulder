import { useState } from "react";
import { Dialog, Button, Kbd, Segmented } from "../ui";
import { useConfigStore } from "../stores/configStore";
import { useMeetingStore } from "../stores/meetingStore";
import { formatShortcut } from "../lib/shortcutLabel";
import { useT } from "../i18n";

/**
 * "Help": the guide behind the Help button of the main window, in two parts.
 * "First steps": the five things to know, in order, and the few keys worth remembering.
 * "If something is wrong": the common problems, each with the one thing to do and, where a page fixes it,
 * a button that opens that page. Everything is plain text; Settings keeps the full list of keys.
 */
const STEPS = ["one", "two", "three", "four", "five"] as const;

/** Each common problem and the page that fixes it: a Settings tab, "wizard" for the guided setup, or null. */
export const HELP_PROBLEMS: ReadonlyArray<{ id: string; tab: string | null }> = [
  { id: "othersMissing", tab: "meeting_audio" },
  { id: "meMissing", tab: "meeting_audio" },
  { id: "aiSilent", tab: "llm" },
  { id: "wrongWords", tab: "vocabulary" },
  { id: "screenShare", tab: null },
  { id: "documents", tab: null },
  { id: "whereMeetings", tab: "general" },
  { id: "setupAgain", tab: "wizard" },
  { id: "report", tab: "about" },
];

type Part = "start" | "problems";

export function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT("launcher");
  const hotkeys = useConfigStore((s) => s.hotkeys);
  const openSettings = useMeetingStore((s) => s.openSettings);
  const [part, setPart] = useState<Part>("start");
  const space = t("helpGuide.keySpace");
  const key = (k: string) => k.replace(/\bSpace\b/g, space);
  const keys: Array<[string, string]> = [
    [formatShortcut("CmdOrCtrl+M"), t("helpGuide.keyStart")],
    [key(hotkeys?.mode_assist ?? "Space"), t("helpGuide.keyAssist")],
    [formatShortcut("CmdOrCtrl+B"), t("helpGuide.keyPanel")],
    [formatShortcut("CmdOrCtrl+,"), t("helpGuide.keySettings")],
  ];
  const go = (tab: string) => {
    onClose();
    // The guided setup comes back the same way the Settings button does: the first run is marked as not done.
    if (tab === "wizard") useConfigStore.getState().setFirstRunCompleted(false);
    else openSettings(tab);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("helpGuide.title")}
      description={part === "start" ? t("helpGuide.intro") : t("helpGuide.problemsIntro")}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("helpGuide.close")}
        </Button>
      }
    >
      <Segmented<Part>
        label={t("helpGuide.partsLabel")}
        value={part}
        onChange={setPart}
        fill
        className="mb-4"
        options={[
          { value: "start", label: t("helpGuide.partStart") },
          { value: "problems", label: t("helpGuide.partProblems") },
        ]}
      />
      {part === "start" ? (
        <>
          <ol className="ui-body space-y-3">
            {STEPS.map((s, i) => (
              <li key={s} className="flex gap-3">
                <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-primary/50 text-sm font-semibold text-foreground">
                  {i + 1}
                </span>
                <span>
                  <span className="block font-semibold text-foreground">{t(`helpGuide.${s}.title`)}</span>
                  <span className="block text-muted-foreground">{t(`helpGuide.${s}.body`)}</span>
                </span>
              </li>
            ))}
          </ol>
          <h3 className="ui-section mt-5 text-foreground">{t("helpGuide.keysTitle")}</h3>
          <ul className="ui-body mt-2 space-y-1.5">
            {keys.map(([k, what]) => (
              <li key={what} className="flex items-center gap-3">
                <Kbd className="min-w-[4.5rem] justify-center">{k}</Kbd>
                <span className="text-foreground">{what}</span>
              </li>
            ))}
          </ul>
          <p className="ui-body mt-4 text-muted-foreground">{t("helpGuide.more")}</p>
        </>
      ) : (
        <ul className="space-y-2" data-help-problems>
          {HELP_PROBLEMS.map(({ id, tab }) => (
            <li key={id}>
              <details className="group rounded-lg border border-border/40 bg-card/40">
                <summary className="ui-body flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 font-semibold text-foreground outline-none hover:bg-card/70 ui-focus ui-focus-sm [&::-webkit-details-marker]:hidden">
                  <span aria-hidden="true" className="inline-block text-muted-foreground transition-transform group-open:rotate-90">
                    ›
                  </span>
                  {t(`helpGuide.problems.${id}.q`)}
                </summary>
                <div className="px-3 pb-3 pl-8">
                  <p className="ui-body text-muted-foreground">{t(`helpGuide.problems.${id}.a`)}</p>
                  {tab && (
                    <Button size="sm" className="mt-2" onClick={() => go(tab)}>
                      {t(`helpGuide.problems.${id}.go`)}
                    </Button>
                  )}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
