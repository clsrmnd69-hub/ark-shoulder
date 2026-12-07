// A few exclusive choices shown as cards, one under the other or side by side, where the chosen one is plain
// to see: a red edge, a lighter fill and a check mark. A radio group: one Tab stop, arrows move and choose.

import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "../lib/utils";

export interface ChoiceCardOption<T extends string = string> {
  value: T;
  label: ReactNode;
  /** One quiet line under the label. */
  description?: ReactNode;
  icon?: ReactNode;
  /** A small grey word after the label ("Recommended"). */
  badge?: ReactNode;
  disabled?: boolean;
}

export interface ChoiceCardsProps<T extends string = string> {
  value: T | null;
  onChange: (value: T) => void;
  options: ChoiceCardOption<T>[];
  /** Accessible name of the group. */
  label: string;
  /** 1: one under the other (default). 2 or 3: side by side, equal widths. */
  columns?: 1 | 2 | 3;
  disabled?: boolean;
  className?: string;
}

export function ChoiceCards<T extends string = string>({ value, onChange, options, label, columns = 1, disabled, className }: ChoiceCardsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const at = Math.max(
    options.findIndex((o) => o.value === value),
    0,
  );

  const go = (to: number, dir: 1 | -1) => {
    const n = options.length;
    for (let k = 0; k < n; k++) {
      const i = (((to + k * dir) % n) + n) % n;
      if (!options[i].disabled) {
        onChange(options[i].value);
        refs.current[i]?.focus();
        return;
      }
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      go(at + 1, 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      go(at - 1, -1);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKey}
      className={cn(
        "grid gap-2",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 sm:grid-cols-2",
        columns === 3 && "grid-cols-1 sm:grid-cols-3",
        className,
      )}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled || o.disabled}
            tabIndex={i === at ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn(
              "ui-focus flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors duration-150 disabled:cursor-default disabled:opacity-50",
              on ? "border-primary bg-foreground/[0.08]" : "border-border/40 hover:border-border hover:bg-accent/40",
            )}
          >
            {o.icon && <span className={cn("mt-0.5 shrink-0", on ? "text-primary" : "text-muted-foreground")} aria-hidden>{o.icon}</span>}
            <span className="min-w-0 flex-1">
              <span className={cn("ui-body block font-medium", on ? "text-foreground" : "text-foreground/90")}>
                {o.label}
                {o.badge && <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 align-middle text-xs font-medium text-muted-foreground">{o.badge}</span>}
              </span>
              {o.description && <span className="ui-body mt-0.5 block text-muted-foreground">{o.description}</span>}
            </span>
            <span
              aria-hidden
              className={cn(
                "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                on ? "border-primary bg-primary text-white" : "border-border",
              )}
            >
              {on && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
