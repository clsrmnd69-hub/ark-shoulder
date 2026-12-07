// "Advanced" on every Settings page: the expert controls sit in a section that starts closed, so the page
// shows only the choices an everyday user makes. One switch in General ("Show advanced settings") opens them
// all by default. The choice is kept on this computer only (it changes how Settings look, nothing else).

import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useT } from "../i18n";
import { Tooltip } from "../ui";
import { cn } from "../lib/utils";

const STORAGE_KEY = "arkShoulder.settings.showAdvanced";
const listeners = new Set<() => void>();

function readShowAdvanced(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let current = readShowAdvanced();

/** Turns the "Show advanced settings" switch on or off (General). Every Advanced section follows it. */
export function setShowAdvanced(on: boolean): void {
  current = on;
  try {
    if (on) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage may be unavailable: the choice then lasts until the window closes.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether the Advanced sections open by default. */
export function useShowAdvanced(): boolean {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

export interface AdvancedSectionProps {
  /** The expert controls. Mounted only while the section is open. */
  children: ReactNode;
  /** A heading other than "Advanced" (e.g. "Technical details"). */
  title?: string;
  /** One line under the heading, saying what is inside. */
  description?: string;
  /** Opens the section on its own (a link that points at something inside it). */
  forceOpen?: boolean;
  className?: string;
  /** Test hook. */
  id?: string;
}

/** A closed "Advanced ▸" section at the bottom of a Settings page. */
export function AdvancedSection({ children, title, description, forceOpen = false, className, id }: AdvancedSectionProps) {
  const t = useT("settings");
  const showAll = useShowAdvanced();
  const [open, setOpen] = useState(showAll || forceOpen);
  const panelId = useId();
  // The General switch opens or closes every section; a link into the section opens it.
  useEffect(() => setOpen(showAll), [showAll]);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  const heading = title ?? t("advanced.title");
  return (
    <section id={id} className={cn("rounded-xl border border-border/30", className)}>
      <Tooltip content={open ? t("advanced.hide") : t("advanced.show")}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="ui-focus flex w-full cursor-pointer items-center gap-2 rounded-xl px-5 py-3.5 text-left hover:bg-accent/40"
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-foreground">{heading}</span>
          <span className="ui-body block text-muted-foreground">{description ?? (open ? t("advanced.hide") : t("advanced.show"))}</span>
        </span>
      </button>
      </Tooltip>
      {open && (
        <div id={panelId} className="flex flex-col gap-4 border-t border-border/20 px-4 pb-4 pt-4">
          {children}
        </div>
      )}
    </section>
  );
}
