/**
 * Straight Line Selling — pacing helpers (prompt + gating signals only).
 * No DB; deterministic heuristics.
 */

import type { ReplyMode } from "@/lib/reply-mode";

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type UserMomentumSignal =
  | "curiosity"
  | "soft_interest"
  | "uncertainty_soft"
  | "pain_revealed"
  | "certainty_emerging"
  | "ready_for_micro_commitment"
  | "ready_for_lead_flow";

/**
 * Coarse read of where the user is in the straight line (for gating + prompt hints).
 */
export function interpretUserMomentumSignal(params: {
  lastUserText: string;
  certaintyTotal: number;
  microCommitmentAffirmed: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemoRequest: boolean;
}): UserMomentumSignal {
  if (params.explicitContactOrDemoRequest || params.explicitLeadInterest) {
    return "ready_for_lead_flow";
  }
  if (params.microCommitmentAffirmed && params.certaintyTotal >= 5) {
    return "ready_for_lead_flow";
  }
  if (params.microCommitmentAffirmed) {
    return "ready_for_micro_commitment";
  }

  const t = norm(params.lastUserText);
  const raw = String(params.lastUserText || "").trim();

  if (t.length < 2) return "curiosity";

  const hasPainWorkload =
    /\b(aikaa|aika|liikaa|kuluu|myynti|asiakaspalvelu|liid|liide|vastaus|vastaaminen|toistuv|käsityö|manuaal|kuormit|stress|kiire|sama(t)? kysym)\b/i.test(
      t
    ) ||
    /\b(yhteydenotto|yhteydenotot|karkaa|kadota|hukku|jää väliin|ei pääse perille|inbound|inquir|leak|slipp|miss)\b/i.test(
      t
    ) ||
    /\b(time|sales|support|leads|manual|repeat)\b/i.test(t);

  /** "Ehkä se että aikaa kuluu…" is pain, not generic uncertainty. */
  if (hasPainWorkload) {
    return "pain_revealed";
  }

  if (
    /^(ehkä|en tiiä|en tiedä|en oo varma|maybe|not sure|dunno)\b/i.test(t) ||
    /\b(en tiiä|en tiedä)\b/i.test(t)
  ) {
    return "uncertainty_soft";
  }

  if (
    /^(kyllä|joo|juu|yes|ok|okei)\b/i.test(t) &&
    raw.length < 28 &&
    !/\b(aikaa|myynti|liid)\b/i.test(t)
  ) {
    return "soft_interest";
  }

  if (params.certaintyTotal >= 7) {
    return "certainty_emerging";
  }

  if (/\b(mikä on|mitä on|what is|how does)\b/i.test(t) || t.length < 48) {
    return "curiosity";
  }

  return "certainty_emerging";
}

export type DelayCloseResult = {
  delay: boolean;
  reason: string;
};

/**
 * When true, do not enter strict lead / demo verbatim — stay in certainty/discovery.
 */
export function shouldDelayCloseForCertainty(params: {
  momentum: UserMomentumSignal;
  certaintyTotal: number;
  microCommitmentAffirmed: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemoRequest: boolean;
}): DelayCloseResult {
  if (params.explicitContactOrDemoRequest || params.explicitLeadInterest) {
    return { delay: false, reason: "explicit_intent_no_delay" };
  }
  if (params.momentum === "ready_for_lead_flow") {
    return { delay: false, reason: "momentum_ready_for_lead_no_delay" };
  }
  if (params.momentum === "pain_revealed" && !params.microCommitmentAffirmed) {
    return {
      delay: true,
      reason: "pain_disclosure_requires_bridge_and_micro_before_demo_or_strict",
    };
  }
  if (
    params.momentum === "pain_revealed" &&
    params.microCommitmentAffirmed &&
    params.certaintyTotal < 5
  ) {
    return { delay: true, reason: "pain_plus_micro_but_certainty_still_too_low" };
  }
  return { delay: false, reason: "no_abrupt_close_guard_triggered" };
}

/** Prompt hint: tie solution to stated pain; no hype. */
export function buildPainLinkedCertaintyBridge(params: { replyLang: "fi" | "en"; sessionSeed: string }): string {
  const fi = [
    "Tyyli: sido ZedChat suoraan käyttäjän kipuun (aika, toistuvat kysymykset, liidit). Esim. jos aikaa kuluu myyntiin ja asiakaspalveluun: 'Jos samat kysymykset pyörii uudestaan, ZedChat voi vastata ne heti sivuilla — silloin jää enemmän aikaa oikeisiin myyntikeskusteluihin.' Ei listaa. Ei 'viestintäalusta parantaa kommunikaatiota' -tyhjää.",
    "Rakenne: 1) Lyhyt looginen linkki kipuun 2) Yksi käytännön helpotus (vähemmän käsityötä / parempi talteenotto). Max 2 lausetta ennen seuraavaa kysymystä.",
  ];
  const en = [
    "Style: tie ZedChat to their pain (time, repeat questions, leads). E.g. if time goes to sales + support: answer repeats on-site so real sales conversations get more airtime. No generic 'communication platform' filler.",
    "Structure: one logical link to pain + one practical relief. Max 2 sentences before the next question.",
  ];
  const pool = params.replyLang === "fi" ? fi : en;
  const n = params.sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  return pool[Math.abs(n) % pool.length];
}

export type MicroCommitmentPick = { lineHint: string };

/** Short, varied micro-commitment phrasing after a certainty bridge (prompt-only). */
export function chooseMicroCommitmentAfterCertainty(params: {
  replyLang: "fi" | "en";
  sessionSeed: string;
}): MicroCommitmentPick {
  const fi = [
    "Kuulostaako tuo teille aidosti hyödylliseltä?",
    "Kuulostaako tuo sellaiselta, mikä helpottaisi arkea?",
    "Kuulostaako tuo tutulta teidän tilanteessa?",
    "Voisi auttaa juuri tuossa kohtaa aika paljon, eikö?",
    "Kuulostaako tuo sellaiselta, mitä kannattaisi ainakin testata?",
  ];
  const en = [
    "Does that sound like something that would actually help you?",
    "That could take a lot of friction off that part — does it feel relevant?",
    "Does that match what you’re seeing day to day?",
    "Is that the first pain you’d want to ease?",
    "Worth a quick look in practice?",
  ];
  const pool = params.replyLang === "fi" ? fi : en;
  const n =
    params.sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0) + 17;
  return { lineHint: pool[Math.abs(n) % pool.length] };
}

export function closeWouldFeelAbrupt(params: {
  delayCloseForCertainty: boolean;
  momentum: UserMomentumSignal;
}): boolean {
  return params.delayCloseForCertainty || params.momentum === "pain_revealed";
}

/** User just named a concrete priority / pain lane (incl. short answers to A/B). */
export function detectMeaningfulPainOrPrioritySignal(lastUserText: string): boolean {
  const t = norm(lastUserText);
  if (t.length < 3 || t.length > 220) return false;
  if (/^(kyllä|joo|juu|ei|en)\s*$/i.test(t)) return false;
  return (
    /\b(yhteydenotto|yhteydenotot|karkaa|kadota|hukku|jää väliin|ei karkaa|ettei.*karkaa|inbound|inquir|leak|slipp|miss)\b/i.test(
      t
    ) ||
    /\b(nope(a|am)?(mat)? vastauk|vastausaika|faster reply|response time|speed)\b/i.test(t) ||
    /\b(säästää\s+aikaa|säästää aikaa|ajansäästö|aikaa kuluu|vie aikaa|save time)\b/i.test(t) ||
    /\b(liid|leads?|capture|tallen|talteen)\b/i.test(t) ||
    (/\b(kumpikin|molemmat|both)\b/.test(t) &&
      /\b(aikaa|liid|vastaus|yhteyden|kysym|support|lead)\b/i.test(t))
  );
}

export type HoldBeforeCtaResult = { hold: boolean; reason: string };

/**
 * One more certainty turn: ack + pain-linked bridge + micro (or narrow) before demo/strict/email.
 */
export function shouldHoldOneMoreTurnBeforeCTA(params: {
  lastUserText: string;
  microCommitmentAffirmed: boolean;
  explicitContactOrDemoRequest: boolean;
  explicitLeadInterest: boolean;
  meaningfulPainDetected: boolean;
  abruptCtaRisk: boolean;
}): HoldBeforeCtaResult {
  if (params.explicitContactOrDemoRequest || params.explicitLeadInterest) {
    return { hold: false, reason: "explicit_intent_no_hold" };
  }
  if (params.microCommitmentAffirmed) {
    return { hold: false, reason: "micro_buy_in_already" };
  }
  if (params.meaningfulPainDetected) {
    return { hold: true, reason: "fresh_priority_need_bridge_then_soft_buy_in" };
  }
  if (params.abruptCtaRisk) {
    return { hold: true, reason: "abrupt_demo_or_strict_risk" };
  }
  return { hold: false, reason: "no_hold" };
}

/** Short, grounded benefit line tied to the user’s stated priority — prompt-only, paraphrase allowed. */
export function buildShortPainBridge(params: {
  replyLang: "fi" | "en";
  lastUserText: string;
  sessionSeed: string;
}): string {
  const t = norm(params.lastUserText);
  const seed = params.sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const fiLeak =
    "Tuo on yksi yleisimmistä syistä ottaa tämä käyttöön: ZedChat voi tavoittaa kävijän heti ja viedä seuraavaan askeleeseen ennen kuin yhteydenotto ehtii kadota. (Parafraasoi lyhyesti; ei feature-listaa.)";
  const enLeak =
    "That’s a common reason teams add this: on-site chat can catch the visitor in the moment and move them to a clear next step before the inquiry goes cold. (Paraphrase short; no feature dump.)";
  const fiSpeed =
    "Tuohon sopii se, että botti voi vastata heti sivuilla, jolloin kävijä ei jää odottamaan. (Pidä 1 lause.)";
  const enSpeed =
    "A good fit there: the widget answers instantly on the page so visitors aren’t left hanging. (Keep to one sentence.)";
  const fiTime =
    "Silloin hyöty on yleensä vähemmässä toistuvassa käsityössä: sama kysymys ei jää sinun pöydällesi uudestaan. (Lyhyt.)";
  const enTime =
    "Usually the win is less repeat manual work—the same question doesn’t land back on your desk again. (Short.)";
  const fiLead =
    "Liidien kannalta idea on, että yhteydenotto tallentuu ja etenee suoraan sivuilta ilman että se hukkuu väliin. (Lyhyt.)";
  const enLead =
    "For leads, the point is capturing the handoff on the site so nothing slips through. (Short.)";
  const fiBoth =
    "Kun molemmat painavat, tämä yleensä auttaa sekä nopeisiin vastauksiin että siihen, ettei yhteydenotto jää väliin. (Yksi lause.)";
  const enBoth =
    "When both hurt, this usually helps with fast replies and not losing the handoff. (One sentence.)";

  let pick = fiTime;
  if (params.replyLang === "en") pick = enTime;
  if (/\b(yhteydenotto|karkaa|kadota|hukku|väliin|leak|slipp|miss)\b/i.test(t)) {
    pick = params.replyLang === "fi" ? fiLeak : enLeak;
  } else if (/\b(nope|vastausaika|speed|faster reply)\b/i.test(t)) {
    pick = params.replyLang === "fi" ? fiSpeed : enSpeed;
  } else if (/\b(liid|lead|capture|tallen)\b/i.test(t)) {
    pick = params.replyLang === "fi" ? fiLead : enLead;
  } else if (/\b(kumpikin|molemmat|both)\b/i.test(t)) {
    pick = params.replyLang === "fi" ? fiBoth : enBoth;
  }

  const variants =
    params.replyLang === "fi"
      ? [pick, fiLeak, fiTime]
      : [pick, enLeak, enTime];
  return variants[Math.abs(seed) % variants.length];
}

export type PostPainNextStep = "micro_commitment" | "practical_narrow" | "demo_bridge" | "lead_flow" | "email";

export function choosePostPainNextStep(params: {
  lastUserText: string;
  microCommitmentAffirmed: boolean;
  explicitDemoOrContact: boolean;
  certaintyTotal: number;
  sessionSeed: string;
}): { step: PostPainNextStep; reason: string } {
  if (params.explicitDemoOrContact) {
    return { step: "demo_bridge", reason: "user_explicit_next_step" };
  }
  if (params.microCommitmentAffirmed && params.certaintyTotal >= 5) {
    return { step: "lead_flow", reason: "micro_yes_and_certainty_ok" };
  }
  if (params.microCommitmentAffirmed) {
    return { step: "demo_bridge", reason: "micro_yes_demo_bridge_natural" };
  }
  const n = Math.abs(
    params.sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0) + 31
  );
  if (n % 5 === 0) {
    return { step: "practical_narrow", reason: "occasional_sharp_narrow_question" };
  }
  return { step: "micro_commitment", reason: "default_soft_buy_in_after_bridge" };
}

export type ShouldAskDemoNowResult = { ask: boolean; blockedReason: string };

export function shouldAskDemoNow(params: {
  explicitContactOrDemoRequest: boolean;
  microCommitmentAffirmed: boolean;
  certaintyTotal: number;
  holdOneTurnBeforeCta: boolean;
  abruptCtaRisk: boolean;
  replyMode: ReplyMode;
}): ShouldAskDemoNowResult {
  if (params.holdOneTurnBeforeCta) {
    return { ask: false, blockedReason: "hold_one_turn_bridge_micro_first" };
  }
  if (params.explicitContactOrDemoRequest) {
    return { ask: true, blockedReason: "explicit_demo_or_contact" };
  }
  if (params.replyMode === "strict_lead_questions") {
    return { ask: true, blockedReason: "configured_flow_includes_demo_step" };
  }
  if (params.microCommitmentAffirmed && !params.abruptCtaRisk) {
    return { ask: true, blockedReason: "soft_buy_in_low_abrupt_risk" };
  }
  if (params.certaintyTotal >= 7 && !params.abruptCtaRisk) {
    return { ask: true, blockedReason: "certainty_built" };
  }
  return { ask: false, blockedReason: "need_relevance_or_micro_first" };
}
