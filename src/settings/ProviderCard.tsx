import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { useT } from "../i18n";
import { Tooltip } from "../ui";
import { TruncatedText } from "../ui/TruncatedText";

/**
 * Shared card of the AI provider settings. Three separate things, shown three
 * different ways so they are never mistaken for one another:
 *  - in use: the provider ARK Shoulder answers with (red edge and a "✓ In use" pill);
 *  - viewing: the card whose details are open (a lighter fill and a quiet ring);
 *  - status: whether the provider is ready (one dot and one word).
 */

/** The dot says the state: green works, grey needs something or is absent, red is the chosen one that does not work. */
export type StatusTone = "ok" | "warn" | "neutral" | "checking" | "problem";

export const STATUS_DOT_CLASS: Record<StatusTone, string> = {
  ok: "bg-success",
  warn: "bg-muted-foreground/60",
  neutral: "bg-muted-foreground/40",
  checking: "bg-muted-foreground/40 animate-pulse",
  problem: "bg-primary",
};

interface ProviderCardProps {
  name: string;
  icon: ReactNode;
  /** Secondary text under the name (not a status). */
  detail?: string;
  /** The one status word of the card and its tone. */
  status: { label: string; tone: StatusTone };
  inUse: boolean;
  viewing: boolean;
  onClick: () => void;
  /** Accessible name; defaults to "<name>, <status>, in use | not in use". */
  ariaLabel?: string;
  /** Hover help: what picking this card does. */
  help?: ReactNode;
  dotTestId?: string;
  dotState?: string;
}

export function InUsePill() {
  const t = useT("settings-llm");
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
      <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
      {t("providerCard.inUse")}
    </span>
  );
}

export function ProviderCard({
  name,
  icon,
  detail,
  status,
  inUse,
  viewing,
  onClick,
  ariaLabel,
  help,
  dotTestId,
  dotState,
}: ProviderCardProps) {
  const t = useT("settings-llm");
  const card = (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={viewing}
      aria-label={
        ariaLabel ??
        t("providerCard.aria", {
          name,
          status: status.label.toLowerCase(),
          use: inUse ? t("providerCard.ariaInUse") : t("providerCard.ariaNotInUse"),
        })
      }
      className={`relative flex flex-col items-start rounded-xl border p-3.5 text-left transition-all duration-150 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
        inUse ? "border-primary" : "border-border/50 hover:border-border hover:bg-accent/50"
      } ${viewing ? "bg-foreground/[0.06] ring-2 ring-foreground/25 ring-offset-1 ring-offset-card" : ""}`}
    >
      <div className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {icon}
        <TruncatedText text={name} className="min-w-0 text-sm font-medium text-foreground" />
        {inUse && <InUsePill />}
      </div>
      {detail && <TruncatedText text={detail} lines={2} className="ui-body mt-1 text-muted-foreground" />}
      <span className={`ui-body mt-1.5 flex w-full items-center gap-1.5 ${status.tone === "problem" ? "font-medium text-primary" : "text-muted-foreground"}`}>
        <span
          data-testid={dotTestId}
          data-state={dotState}
          aria-hidden="true"
          className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASS[status.tone]}`}
        />
        <span className="min-w-0 break-words">{status.label}</span>
      </span>
    </button>
  );
  return help ? <Tooltip content={help}>{card}</Tooltip> : card;
}
