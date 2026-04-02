export const OUTCOME_CTA_DEFAULTS = {
  lead: "Request free assessment",
  product: "View product",
  booking: "Book now",
} as const;

export type OutcomeModeWithCta = keyof typeof OUTCOME_CTA_DEFAULTS;

const ALL = Object.values(OUTCOME_CTA_DEFAULTS);

export function isKnownOutcomeCtaDefault(value: string): boolean {
  const t = String(value ?? "").trim();
  return ALL.includes(t as (typeof ALL)[number]);
}

/** When mode changes: fill empty, or replace previous mode default / any stock default with the new mode default. */
export function nextCtaLabelAfterModeChange(
  previousMode: "none" | OutcomeModeWithCta,
  nextMode: "none" | OutcomeModeWithCta,
  currentLabel: string
): string {
  if (nextMode === "none") return currentLabel;
  const nextDef = OUTCOME_CTA_DEFAULTS[nextMode];
  const t = String(currentLabel ?? "").trim();
  if (!t) return nextDef;

  if (previousMode !== "none" && previousMode !== nextMode) {
    const prevDef = OUTCOME_CTA_DEFAULTS[previousMode as OutcomeModeWithCta];
    if (t === prevDef) return nextDef;
  }

  if (isKnownOutcomeCtaDefault(t) && t !== nextDef) return nextDef;

  return currentLabel;
}

export function defaultCtaForMode(mode: OutcomeModeWithCta): string {
  return OUTCOME_CTA_DEFAULTS[mode];
}
