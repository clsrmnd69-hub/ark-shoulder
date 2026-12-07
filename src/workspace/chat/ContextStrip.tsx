import { Tooltip } from "../../ui";
import { TruncatedText } from "../../ui/TruncatedText";
import { useT } from "../../i18n";
import type { ContextReport } from "../../lib/types";
import { cn } from "../../lib/utils";
import { COLUMN } from "./column";
import type { WaveSubject } from "./ContextCard";

/** How full the budget is, 0 to 100 (an empty or unknown budget is empty). */
export function fillPercent(used: number, budget: number): number {
  if (!(budget > 0) || !(used > 0)) return 0;
  return Math.min(100, Math.max(1, Math.round((used / budget) * 100)));
}

/** From this share of the budget the chat says, in words, that it is getting long. */
export const ALMOST_FULL_PERCENT = 80;

/**
 * One calm line over the question box, in plain words: where the answer looks ("Search in: all meetings") and
 * a link to what the AI receives. No model name (the bar at the bottom says it) and no token numbers: those are
 * in the Context card of the right panel, behind "Technical details". When the chat is nearly full the line
 * says so and suggests a new chat.
 */
export function ContextStrip({
  report,
  subject,
  estimating,
  failed,
  model,
  scope,
  onReveal,
}: {
  report: ContextReport | null;
  subject: WaveSubject;
  estimating: boolean;
  failed: boolean;
  /** The model this chat runs on: said only in the hover help (the bottom bar names the AI). */
  model: string;
  /** Which meetings are in scope ("All meetings"). */
  scope: string;
  /** Show the context card in the library panel. */
  onReveal: () => void;
}) {
  const t = useT("chatContext");
  const heading = t(`heading.${subject}`);
  const percent = report ? fillPercent(report.used, report.budget) : 0;
  const full = percent >= ALMOST_FULL_PERCENT;
  const numbers = report
    ? t(full ? "strip.almostFull" : "strip.details")
    : estimating
      ? t("estimating")
      : failed
        ? t("noEstimate")
        : t("strip.details");
  return (
    <section aria-label={t("section")} className="pb-1.5" data-context-strip>
      <div className={cn(COLUMN, "flex items-center gap-2")}>
        <div className="ui-meta flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
          <TruncatedText text={t("strip.scope", { scope })} className="min-w-0 shrink" />
        </div>
        <Tooltip content={t("strip.plainHelp", { model })}>
          <button
            type="button"
            onClick={onReveal}
            aria-label={t("strip.label", { heading, numbers })}
            data-strip-full={full || undefined}
            data-strip-fill={percent}
            className={cn(
              "ui-meta inline-flex h-6 shrink-0 items-center gap-2 rounded-md px-1.5 outline-none transition-colors hover:bg-accent hover:text-foreground ui-focus ui-focus-sm",
              full ? "font-medium text-destructive" : "text-muted-foreground underline decoration-dotted underline-offset-2",
            )}
          >
            <span>{numbers}</span>
          </button>
        </Tooltip>
      </div>
    </section>
  );
}
