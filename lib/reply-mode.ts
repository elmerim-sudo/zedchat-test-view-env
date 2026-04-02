import { isSoftCtaDeferral } from "@/lib/sales-continuity";

/** Turn intent string from chat route (kept loose to avoid circular imports). */
export type ChatTurnIntent =
  | "contact"
  | "pricing"
  | "features"
  | "how_it_works"
  | "comparison"
  | "objection"
  | "buying_signal"
  | "generic_info"
  | "other";

/** Single source of truth for assistant behavior this turn (prompt, CTA, lead flow). */
export type ReplyMode =
  | "post_lead"
  | "user_correction"
  | "confusion_recovery"
  | "greeting"
  | "pure_info"
  | "lead_declined"
  /** Soft “not yet” / meta sales feedback after a CTA-ish offer — keep selling, no passive CS exit. */
  | "cta_declined_continue_selling"
  | "discovery"
  | "certainty_build"
  | "pain_clarification"
  | "objection_handling"
  | "strict_lead_questions"
  | "lead_capture";

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** User wants contact / demo / quote explicitly — never treat as pure_info. */
export function explicitContactOrDemoRequest(lastUserText: string): boolean {
  const t = norm(lastUserText);
  return (
    /\b(ota yhteyttä|yhteystiedot|sähköpost|email me|contact me|book a demo|varaa|demo|tarjous|quote|pyydän tarjouksen|haluan (demon|demoa|kokeilla|varata))\b/i.test(
      t
    ) || /\b(call me|schedule|sign up|subscribe)\b/i.test(t)
  );
}

/**
 * Factual / educational questions — answer first, no email, no strict lead, no hard CTA.
 */
export function isPureInfoIntent(turnIntent: ChatTurnIntent, lastUserText: string): boolean {
  if (explicitContactOrDemoRequest(lastUserText)) return false;
  const t = norm(lastUserText);
  if (t.length < 3) return false;

  if (
    ["generic_info", "how_it_works", "pricing", "features", "comparison"].includes(turnIntent)
  ) {
    return true;
  }

  if (
    /\b(mitä palvelu|mitä palveluja|mitä te tarjo|mitä teette|mitä kaikkea te|mitä tähän kuuluu|mitä te oikeasti|mitä hyötyä|mitä hyötyä tästä|mitä eroa|mitä eroa on|mitä tämä maksaa|mitä se maksaa|paljonko maksaa|paljonko hinta|mitä hinta|what services|what do you (offer|do)|what exactly do you do|what are you selling|what('s| is) included|what('s| is) the difference|what('s| is) the benefit|how much (does|do|is|are)|how does (this|it) work|tell me what you)\b/i.test(
      t
    )
  ) {
    return true;
  }

  return /\b(mikä on|mitä on|mitä tämä|mitä teette|kuka olette|what is|what does|tell me about|miten (tämä|se) toimii|how does (it|this|zedchat)|paljonko|how much|hinta|price|pricing|maksaa|cost)\b/i.test(
    t
  );
}

const WEAK_AFFIRMATIVE_ONLY =
  /^(kyllä|joo|juu|jep|yes|sure|yep|ok|okei|okei\.?|ok\.?)$/i;

/**
 * Short vague / uncertain / negative replies — ease the decision; do not freeze or coach-speak.
 * Not used when the user is asking a clear question (handled by pure_info) or in strict lead flow.
 */
export function isVagueObjectionOrWeakNegative(lastUserText: string): boolean {
  const raw = String(lastUserText || "").trim();
  if (raw.length < 2 || raw.length > 72) return false;
  if (WEAK_AFFIRMATIVE_ONLY.test(raw)) return false;
  if (isSoftCtaDeferral(lastUserText)) return false;

  const t = norm(lastUserText);
  if (t.split(/\s+/).filter(Boolean).length > 10) return false;

  if (/\?\s*$/.test(raw) && raw.length > 32) return false;

  if (
    /^(mikä|mitä|millainen|kuinka|miten|miksi|milloin|missä|paljonko|who|what|how|why|when|where|can you|could you|voitteko|voisitteko)\b/i.test(
      t
    )
  ) {
    return false;
  }

  if (/^(ei|ei\.|eipä|eikä|ehkä|en tiedä|en tiiä|en oo varma|en ole varma|ei oikeesta|ei oikeastaan|ei oo|en osaa sanoa|ei hajuakaan|empä tiedä|en tiedä vielä|en uskalla|ei nyt|ei tällä hetkellä|ei välttämättä|en varmaan|saatan|toi on vaikea|vaikea sanoa|jaa en|en kai)\b/i.test(
    t
  )) {
    return true;
  }

  if (
    /^(no|nope|nah|maybe|idk|i dont know|i don'?t know|dunno|not sure|unsure|perhaps|no idea|not really)\b/i.test(
      t
    )
  ) {
    return true;
  }

  if (/^ei\s*$/i.test(t)) return true;

  if (/^(ei oo|ei o)\b/i.test(t)) return true;

  return false;
}

export type ResolveReplyModeParams = {
  leadCaptured: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  /** Soft CTA deferral / sales meta-feedback — continue selling (not passive exit). */
  ctaDeclinedContinueSellingActive: boolean;
  /** User said no to the active configured lead step — pause flow, low-pressure reply. */
  leadStepDeclinedThisTurn: boolean;
  gateActive: boolean;
  leadQuestionFlowUnlocked: boolean;
  leadQuestionFlowCompleted: boolean;
  hasNextConfiguredQuestion: boolean;
  objectionHandlingActive: boolean;
  /** Strict configured questions may run this turn (certainty / commitment / explicit intent). */
  canEnterStrictLeadQuestionFlow: boolean;
  /** User said both pains apply (e.g. "kumpikin") — deepen before scripted LEAD_QUESTIONS. */
  dualPainSignalThisTurn: boolean;
};

/**
 * Single canonical priority chain (do not duplicate elsewhere):
 * post_lead → user_correction → confusion → greeting → strict_lead → lead_capture →
 * pure_info → cta_declined_continue → lead_declined → pain_clarification →
 * objection_handling → certainty_build → discovery
 */
export function resolveReplyMode(p: ResolveReplyModeParams): {
  mode: ReplyMode;
  reason: string;
} {
  if (p.leadCaptured) {
    return { mode: "post_lead", reason: "canonical_1_post_lead" };
  }
  if (p.userCorrectionActive) {
    return { mode: "user_correction", reason: "canonical_2_user_correction" };
  }
  if (p.confusionRecoveryActive) {
    return { mode: "confusion_recovery", reason: "canonical_3_confusion_recovery" };
  }
  if (p.greetingModeActive) {
    return { mode: "greeting", reason: "canonical_4_greeting" };
  }

  if (p.gateActive && p.leadQuestionFlowUnlocked) {
    if (p.hasNextConfiguredQuestion && p.canEnterStrictLeadQuestionFlow) {
      return { mode: "strict_lead_questions", reason: "canonical_5_strict_lead_questions" };
    }
    if (p.leadQuestionFlowCompleted) {
      return { mode: "lead_capture", reason: "canonical_6_lead_capture" };
    }
  }

  if (p.pureInfoModeActive) {
    return { mode: "pure_info", reason: "canonical_7_pure_info" };
  }

  if (p.ctaDeclinedContinueSellingActive) {
    return {
      mode: "cta_declined_continue_selling",
      reason: "canonical_8_cta_declined_continue_selling",
    };
  }

  if (p.leadStepDeclinedThisTurn) {
    return { mode: "lead_declined", reason: "canonical_9_lead_declined" };
  }

  if (
    p.gateActive &&
    p.leadQuestionFlowUnlocked &&
    p.hasNextConfiguredQuestion &&
    p.dualPainSignalThisTurn &&
    !p.canEnterStrictLeadQuestionFlow
  ) {
    return { mode: "pain_clarification", reason: "canonical_10_pain_clarification" };
  }

  if (p.objectionHandlingActive) {
    return { mode: "objection_handling", reason: "canonical_11_objection_handling" };
  }

  if (p.gateActive && p.leadQuestionFlowUnlocked && p.hasNextConfiguredQuestion && !p.canEnterStrictLeadQuestionFlow) {
    return { mode: "certainty_build", reason: "canonical_12_certainty_build" };
  }

  return { mode: "discovery", reason: "canonical_13_discovery" };
}
