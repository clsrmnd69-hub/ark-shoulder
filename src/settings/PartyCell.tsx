import type { ReactNode } from "react";
import { cn } from "../lib/utils";

/**
 * One part of a party card (You or The others). The cards are plain columns, so each shows its volume right
 * under its own source; `row` only orders the parts when a card is laid out as a grid. A part with nothing
 * in it takes no space.
 */
export function Cell({ row, className, children }: { row: number; className?: string; children?: ReactNode }) {
  return (
    <div style={{ gridRow: row }} className={cn("min-w-0 px-4 empty:hidden", className)}>
      {children}
    </div>
  );
}
