import i18n from "../../i18n";
import type { ContextDepth, DepthBudgets } from "../../lib/types";

/** The depth choices with their names in the current language (read at call time). */
export function depthOptions(): Array<{ value: ContextDepth; label: string }> {
  return [
    { value: "lean", label: i18n.t("chat:depth.label.lean") },
    { value: "balanced", label: i18n.t("chat:depth.label.balanced") },
    { value: "deep", label: i18n.t("chat:depth.label.deep") },
  ];
}

/**
 * What a depth means, in the budget the chat's model really gets (`ContextReport.depth_budgets`:
 * it differs by model and window). Until the backend has said, the words carry no number.
 */
export function depthText(depth: ContextDepth, _budgets?: DepthBudgets | null): string {
  // Plain words only: the budget in tokens is technical (the Context card shows it under Technical details).
  return i18n.t(`chat:depth.text.${depth}.noLimit`);
}
