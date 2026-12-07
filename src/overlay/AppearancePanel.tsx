import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useConfigStore } from "../stores/configStore";
import { ColorPickerButton } from "../components/ColorPickerButton";
import { Tooltip } from "../ui";
import { useT } from "../i18n";

/** Limits of every text size the meeting window lets you set (the same as before). */
export const TEXT_LIMITS = {
  transcript: { min: 10, max: 20 },
  translation: { min: 9, max: 18 },
  answers: { min: 8, max: 32 },
} as const;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** "A- A+" in the meeting header: every text of the window one step smaller or larger at once. */
export function bumpTextSize(delta: number): void {
  const s = useConfigStore.getState();
  s.setTranscriptFontSize(clamp((s.transcriptFontSize ?? 13) + delta, TEXT_LIMITS.transcript.min, TEXT_LIMITS.transcript.max));
  s.setTranslationFontSize(clamp((s.translationFontSize ?? 12) + delta, TEXT_LIMITS.translation.min, TEXT_LIMITS.translation.max));
  s.setAiResponseFontSize(clamp((s.aiResponseFontSize ?? 12) + delta, TEXT_LIMITS.answers.min, TEXT_LIMITS.answers.max));
}

/**
 * "Appearance": every text setting of the meeting window (sizes, colours, line spacing, side
 * margins, alignment), out of the meeting view and opened from More. It stays open while you
 * try the settings (a colour picker opens on top of it); Escape or the close button put it away.
 */
export function AppearancePanel({ onClose }: { onClose: () => void }) {
  const t = useT("overlay");
  const transcriptFontSize = useConfigStore((s) => s.transcriptFontSize ?? 13);
  const translationFontSize = useConfigStore((s) => s.translationFontSize ?? 12);
  const transcriptTextColor = useConfigStore((s) => s.transcriptTextColor ?? "#e4e4e7");
  const translationTextColor = useConfigStore((s) => s.translationTextColor ?? "#fbbf24");
  const aiResponseFontSize = useConfigStore((s) => s.aiResponseFontSize ?? 12);
  const aiResponseTextColor = useConfigStore((s) => s.aiResponseTextColor ?? "#d4d4d8");
  const aiResponseLineHeight = useConfigStore((s) => s.aiResponseLineHeight ?? 1.6);
  const aiResponseHPad = useConfigStore((s) => s.aiResponseHPad ?? 0);
  const aiResponseAlign = useConfigStore((s) => s.aiResponseAlign ?? "left");
  const set = useConfigStore.getState;
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    boxRef.current?.querySelector<HTMLElement>("button")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  return (
    <div
      ref={boxRef}
      role="dialog"
      aria-label={t("appearance.title")}
      className="absolute right-3 top-full z-50 mt-1 w-[330px] max-h-[70vh] overflow-y-auto rounded-xl border border-border/40 bg-popover p-3 text-popover-foreground shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">{t("appearance.title")}</h2>
        <Tooltip content={t("appearance.close")}>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("appearance.close")}
            className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground ui-focus"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>

      <Section title={t("appearance.transcript")}>
        <Stepper
          label={t("appearance.size")}
          value={String(transcriptFontSize)}
          less={t("transcriptPanel.smallerText")}
          more={t("transcriptPanel.largerText")}
          onLess={() => set().setTranscriptFontSize(clamp(transcriptFontSize - 1, TEXT_LIMITS.transcript.min, TEXT_LIMITS.transcript.max))}
          onMore={() => set().setTranscriptFontSize(clamp(transcriptFontSize + 1, TEXT_LIMITS.transcript.min, TEXT_LIMITS.transcript.max))}
        />
        <Row label={t("appearance.color")}>
          <ColorPickerButton value={transcriptTextColor} onChange={set().setTranscriptTextColor} label={t("transcriptPanel.textColor")} />
        </Row>
      </Section>

      <Section title={t("appearance.translation")}>
        <Stepper
          label={t("appearance.size")}
          value={String(translationFontSize)}
          less={t("transcriptPanel.smallerTranslation")}
          more={t("transcriptPanel.largerTranslation")}
          onLess={() => set().setTranslationFontSize(clamp(translationFontSize - 1, TEXT_LIMITS.translation.min, TEXT_LIMITS.translation.max))}
          onMore={() => set().setTranslationFontSize(clamp(translationFontSize + 1, TEXT_LIMITS.translation.min, TEXT_LIMITS.translation.max))}
        />
        <Row label={t("appearance.color")}>
          <ColorPickerButton value={translationTextColor} onChange={set().setTranslationTextColor} label={t("transcriptPanel.translationColor")} />
        </Row>
      </Section>

      <Section title={t("aiResponse.typeset.title")}>
        <Stepper
          label={t("appearance.size")}
          value={String(aiResponseFontSize)}
          less={t("aiResponse.typeset.smaller")}
          more={t("aiResponse.typeset.larger")}
          onLess={() => set().setAiResponseFontSize(clamp(aiResponseFontSize - 1, TEXT_LIMITS.answers.min, TEXT_LIMITS.answers.max))}
          onMore={() => set().setAiResponseFontSize(clamp(aiResponseFontSize + 1, TEXT_LIMITS.answers.min, TEXT_LIMITS.answers.max))}
        />
        <Row label={t("appearance.color")}>
          <ColorPickerButton value={aiResponseTextColor} onChange={set().setAiResponseTextColor} label={t("aiResponse.typeset.color")} />
        </Row>
        <Stepper
          label={t("appearance.lineHeight")}
          value={aiResponseLineHeight.toFixed(1)}
          less={t("aiResponse.typeset.lineHeightLess")}
          more={t("aiResponse.typeset.lineHeightMore")}
          onLess={() => set().setAiResponseLineHeight(Math.max(1.0, parseFloat((aiResponseLineHeight - 0.1).toFixed(1))))}
          onMore={() => set().setAiResponseLineHeight(Math.min(3.0, parseFloat((aiResponseLineHeight + 0.1).toFixed(1))))}
        />
        <Stepper
          label={t("appearance.margin")}
          value={String(aiResponseHPad)}
          less={t("aiResponse.typeset.marginLess")}
          more={t("aiResponse.typeset.marginMore")}
          onLess={() => set().setAiResponseHPad(Math.max(0, aiResponseHPad - 4))}
          onMore={() => set().setAiResponseHPad(Math.min(80, aiResponseHPad + 4))}
        />
        <Row label={t("appearance.align")}>
          <div className="flex overflow-hidden rounded-md border border-border/40" role="group" aria-label={t("appearance.align")}>
            {(["left", "center", "right"] as const).map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => set().setAiResponseAlign(a)}
                aria-pressed={aiResponseAlign === a}
                className={`whitespace-nowrap px-2 py-1 text-xs transition-colors ui-focus ${
                  aiResponseAlign === a ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                {t(`appearance.alignOption.${a}`)}
              </button>
            ))}
          </div>
        </Row>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border/20 py-2 first-of-type:border-t-0">
      <h3 className="mb-1 text-xs font-semibold text-foreground">{title}</h3>
      <div className="flex flex-col gap-1">{children}</div>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function Stepper({ label, value, less, more, onLess, onMore }: { label: string; value: string; less: string; more: string; onLess: () => void; onMore: () => void }) {
  const btn = "flex h-7 w-7 items-center justify-center rounded-md border border-border/40 text-sm text-foreground/80 hover:bg-accent hover:text-foreground ui-focus";
  return (
    <Row label={label}>
      <div className="flex items-center gap-1.5">
        <Tooltip content={less}>
          <button type="button" onClick={onLess} aria-label={less} className={btn}>−</button>
        </Tooltip>
        <span className="w-8 text-center text-[13px] tabular-nums text-foreground/90">{value}</span>
        <Tooltip content={more}>
          <button type="button" onClick={onMore} aria-label={more} className={btn}>+</button>
        </Tooltip>
      </div>
    </Row>
  );
}
