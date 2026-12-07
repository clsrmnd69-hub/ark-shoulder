import { forwardRef, type CSSProperties, type InputHTMLAttributes } from "react";
import { cn } from "../lib/utils";

export type RangeInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

/**
 * A slider. The part already travelled is red, the part still to go dark grey (index.css, .ui-range), the
 * same in every browser engine the app runs on: the fill is drawn from the value, so it needs no native
 * accent support.
 */
export const RangeInput = forwardRef<HTMLInputElement, RangeInputProps>(function RangeInput({ className, style, ...props }, ref) {
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const value = Number(props.value ?? props.defaultValue ?? min);
  const span = max - min;
  const pct = span > 0 && Number.isFinite(value) ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0;
  return (
    <input
      ref={ref}
      type="range"
      {...props}
      className={cn("ui-range", className)}
      style={{ ...style, "--range-pct": `${pct}%` } as CSSProperties}
    />
  );
});
