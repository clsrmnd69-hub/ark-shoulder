import { useEffect, useRef } from "react";
import { Pin, X } from "lucide-react";
import type { AIResponse } from "../lib/types";
import { liveAnswerName } from "./liveActionNames";
import { useAIActionsStore } from "../stores/aiActionsStore";
import { formatAnswerTime, previewLine } from "./responseFormat";
import { useT } from "../i18n";
import { Tooltip } from "../ui";
import { TruncatedText } from "../ui/TruncatedText";

/**
 * Every answer of the meeting, newest first, sliding in over the response
 * area. Arrow keys move between answers, Enter opens one, Escape closes.
 */
export function ResponseHistoryList({
  responses,
  pinnedIds,
  selectedId,
  meetingStart,
  subjects = {},
  onSelect,
  onClose,
}: {
  responses: AIResponse[];
  pinnedIds: Set<string>;
  selectedId: string | null;
  meetingStart: number | null;
  /** Answer id -> the question it answered, for the answers that were about one. */
  subjects?: Record<string, string>;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT("overlay");
  const actions = useAIActionsStore((s) => s.configs.actions);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Focus the answer on screen (or the newest) when the list opens.
  useEffect(() => {
    const idx = Math.max(0, responses.findIndex((r) => r.id === selectedId));
    itemRefs.current[idx]?.focus();
    // Only on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    const idx = itemRefs.current.findIndex((el) => el === document.activeElement);
    const move = (to: number) => {
      e.preventDefault();
      itemRefs.current[(to + responses.length) % responses.length]?.focus();
    };
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        onClose();
        break;
      case "ArrowDown":
        move(idx + 1);
        break;
      case "ArrowUp":
        move(idx - 1);
        break;
      case "Home":
        move(0);
        break;
      case "End":
        move(responses.length - 1);
        break;
    }
  };

  return (
    <div
      className="history-slide-enter absolute inset-0 z-10 flex flex-col rounded-lg bg-card/95 backdrop-blur-md"
      role="dialog"
      aria-label={t("responseHistory.label")}
      onKeyDown={onKeyDown}
    >
      <div className="flex shrink-0 items-center justify-between px-1 pb-1.5">
        <span className="text-xs font-semibold text-muted-foreground">
          {t("responseHistory.title", { count: responses.length })}
        </span>
        <Tooltip content={t("responseHistory.close")}>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground"
            aria-label={t("responseHistory.close")}
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        {responses.map((r, idx) => {
          const selected = r.id === selectedId;
          const name = liveAnswerName(actions, r.mode, t);
          const question = subjects[r.id];
          // "the question" for a plain answer to it, "Shorter · the question" for another action on it, else the action.
          const title = question ? (r.mode === "Assist" ? `“${question}”` : `${name} · “${question}”`) : name;
          return (
            <li key={r.id}>
              <button
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => onSelect(r.id)}
                aria-current={selected ? "true" : undefined}
                className={`w-full rounded-lg px-2 py-1.5 text-left transition-colors duration-150 ${
                  selected ? "bg-primary/10" : "hover:bg-accent/40"
                }`}
              >
                <span className="flex items-center gap-2">
                  <TruncatedText text={title} className={`min-w-0 text-xs font-semibold ${selected ? "text-foreground" : "text-foreground/85"}`} />
                  {pinnedIds.has(r.id) && <Pin className="h-2.5 w-2.5 shrink-0 text-warning/70" aria-label={t("responseHistory.pinned")} />}
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                    {formatAnswerTime(r.timestamp, meetingStart)}
                  </span>
                </span>
                <TruncatedText text={previewLine(r.content)} className="mt-0.5 block text-xs text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
