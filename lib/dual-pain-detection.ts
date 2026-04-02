/**
 * Detects when the user affirms *both* sides of an A/B discovery split (time vs leads, etc.).
 * Used to delay strict configured lead questions until relevance is deepened.
 */

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * User signals both pains/benefits apply — high-value discovery; do not jump to qualification yet.
 */
export function detectDualPainSignal(lastUserText: string): boolean {
  const raw = String(lastUserText || "").trim();
  if (raw.length < 4 || raw.length > 160) return false;

  const t = norm(lastUserText);

  if (
    /\b(kumpikin|kumpikaan|molemmat|molemmissa|molempi|sekä että|sekä\s+että|samaan aikaan molemmat)\b/i.test(
      t
    )
  ) {
    return true;
  }

  if (/\b(both|both really|kind of both|both equally)\b/i.test(t)) {
    return true;
  }

  if (/\b(oikeestaan kumpikin|oikeastaan kumpikin|tavallaan molemmat)\b/i.test(t)) {
    return true;
  }

  if (/\b(ajansäästö|liidit|liidejä|aikaa|myyntiä)\b/i.test(t) && /\b(kumpikin|molemmat|both)\b/i.test(t)) {
    return true;
  }

  return false;
}

export type LeadFlowDelayResult = {
  delay: boolean;
  reason: string;
};

/**
 * When to postpone entering configured strict lead questions for a deeper discovery turn.
 */
export function shouldDelayLeadQuestionFlowForBetterDiscovery(params: {
  dualPainSignal: boolean;
  hasAnsweredConfiguredQuestion: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemoRequest: boolean;
}): LeadFlowDelayResult {
  if (params.hasAnsweredConfiguredQuestion) {
    return { delay: false, reason: "already_in_configured_sequence_no_delay" };
  }
  if (params.explicitContactOrDemoRequest || params.explicitLeadInterest) {
    return { delay: false, reason: "explicit_intent_overrides_discovery_delay" };
  }
  if (params.dualPainSignal) {
    return { delay: true, reason: "dual_pain_signal_requires_clarification_not_strict_qualification" };
  }
  return { delay: false, reason: "no_delay_rule_matched" };
}

/**
 * Prompt-only hint: structure for pain_clarification / dual-pain turns (FI/EN).
 */
export function buildBenefitBridgeFromPain(params: { replyLang: "fi" | "en" }): string {
  return params.replyLang === "fi"
    ? "Kaksi lausetta: Lause 1 = lyhyt tulkinta (tuollainen yhdistelmä on yleinen) + yksi lyhyt grounded hyöty kivusta (vähemmän toistuvaa käsityötä, parempi talteenotto) — ei 'Selvä, kiitos' -tyhjäaloitusta. Lause 2 = yksi konkreettinen tarkennus (esim. samat kysymykset vs yhteydenotot karkaavat). ÄLÄ: kerro lyhyesti yrityksestäsi / configured LEAD_QUESTIONS / email."
    : "Two sentences: Sentence 1 = brief read (that combo is common) + one short grounded benefit tied to their pain. Sentence 2 = one concrete follow-up (e.g. repeat questions vs leads slipping). Do NOT: company bio ask / configured LEAD_QUESTIONS / email yet.";
}
