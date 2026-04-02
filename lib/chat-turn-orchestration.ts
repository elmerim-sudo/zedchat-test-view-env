/**
 * Single orchestration layer for chat/public: turn classification, answer obligation,
 * stage label, CTA readiness, domain follow-ups, off-topic, and one FINE_TUNING block.
 */

import type { BusinessDomainProfile } from "@/lib/domain-sales-adapter";
import type { ChatTurnIntent } from "@/lib/reply-mode";
import type { ReplyMode } from "@/lib/reply-mode";
import { explicitContactOrDemoRequest, isPureInfoIntent } from "@/lib/reply-mode";
import {
  isGreetingOnlyMessage,
  isNeutralAcknowledgmentOnly,
  userShowsMeaningfulLeadInterest,
} from "@/lib/greeting-detection";
import {
  hasLocalServiceSalesMomentum,
  isHomeLikeLocalServiceDomain,
} from "@/lib/local-service-cta-momentum";
import type { SalesStageLabel, UserTurnType } from "@/lib/chat-sales-turn-types";

export type { SalesStageLabel, UserTurnType } from "@/lib/chat-sales-turn-types";

export type BestDomainFollowUp = {
  followUpType: string;
  instruction: string;
  whyChosen: string;
};

function norm(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ctxHas(ctx: string, re: RegExp): boolean {
  return re.test(String(ctx || "").toLowerCase());
}

/** User message looks like off-topic trivia / weather / politics — stay in business lane. */
export function detectOffTopicUserMessage(
  lastUserText: string,
  opts?: { kbContextChars?: number }
): boolean {
  const t = norm(lastUserText);
  if (t.length === 0 || t.length > 160) return false;
  if ((opts?.kbContextChars ?? 0) > 400 && /\?/.test(lastUserText)) return false;

  if (
    /\b(palvelu|tarjous|hinta|tilaus|katon|katto|remont|sähköpost|email|yhteys|tilaa|varaa|demo|www\.|http)\b/i.test(
      lastUserText
    )
  ) {
    return false;
  }

  const patterns = [
    /\b(sää|sää tänään|ilmasto|weather|forecast|lämpötila)\b/i,
    /\b(presidentti|president|pääministeri|prime minister)\b/i,
    /\b(politi|vaalit|election|eduskunta|parliament)\b/i,
    /\b(mikä on \w+ pääkaupunki|capital of|trivia|visa)\b/i,
    /\b(mm\.? kis|world cup|olympia|jalkapallon)\b/i,
  ];
  return patterns.some((re) => re.test(t));
}

export function detectPainOrUrgencyStatement(lastUserText: string): boolean {
  const t = norm(lastUserText);
  if (t.length > 220) return false;
  return /\b(akuutti|kiire|heti|vuot|vuoto|koste|kosteus|hätä|urgent|asap|leak|water damage|tarvitsen apua|quickly)\b/i.test(
    t
  );
}

export function detectCtaReadinessSignals(lastUserText: string): boolean {
  const t = norm(lastUserText);
  return /\b(tule katsomaan|käy katsomassa|tarkastus|arvio|arvion|päästä eteenpäin|next step|get a quote|request quote|varaa|book|schedule|ota yhteyttä|contact|sähköpost|email me|lähetä tarjous)\b/i.test(
    t
  );
}

export function classifyUserTurn(params: {
  lastUserText: string;
  turnIntent: ChatTurnIntent;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  explicitLeadInterest: boolean;
  offTopicDetected: boolean;
}): UserTurnType {
  const t = params.lastUserText;
  if (params.offTopicDetected) return "off_topic";
  if (params.userCorrectionActive) return "objection_correction_confusion";
  if (params.confusionRecoveryActive) return "objection_correction_confusion";
  if (params.greetingModeActive || isGreetingOnlyMessage(t)) return "greeting";
  if (params.explicitLeadInterest || explicitContactOrDemoRequest(t)) return "lead_intent";
  if (params.pureInfoModeActive || isPureInfoIntent(params.turnIntent, t)) {
    return "direct_info_question";
  }
  if (isNeutralAcknowledgmentOnly(t)) return "neutral_acknowledgment";
  if (detectPainOrUrgencyStatement(t)) return "pain_statement";
  if (userShowsMeaningfulLeadInterest(t)) return "lead_intent";
  if (/[?]/.test(t) && t.length < 200) return "clarification";
  return "other";
}

export function computeAnswerFirstObligation(params: {
  userTurnType: UserTurnType;
  pureInfoModeActive: boolean;
}): { required: boolean; reason: string } {
  if (params.userTurnType === "cta_continue_selling") {
    return { required: false, reason: "defer_continuation_forward_motion" };
  }
  if (params.pureInfoModeActive || params.userTurnType === "direct_info_question") {
    return { required: true, reason: "factual_or_list_question" };
  }
  if (params.userTurnType === "clarification") {
    return { required: true, reason: "user_asked_question" };
  }
  return { required: false, reason: "n_a" };
}

export function mapReplyModeToSalesStage(replyMode: ReplyMode): SalesStageLabel {
  switch (replyMode) {
    case "greeting":
      return "rapport";
    case "pure_info":
    case "discovery":
      return "info_discovery";
    case "pain_clarification":
      return "pain_clarification";
    case "certainty_build":
      return "certainty_building";
    case "objection_handling":
      return "certainty_building";
    case "strict_lead_questions":
      return "micro_commitment";
    case "lead_capture":
      return "lead_capture";
    case "post_lead":
      return "post_lead";
    case "lead_declined":
      return "info_discovery";
    case "cta_declined_continue_selling":
      return "certainty_building";
    default:
      return "info_discovery";
  }
}

export function computeOrchestratedCtaReadiness(params: {
  lastUserText: string;
  explicitContactOrDemo: boolean;
  explicitLeadInterest: boolean;
  neutralAckOnly: boolean;
  userTurnType: UserTurnType;
  certaintyTotal: number;
  microCommitmentAffirmed: boolean;
  domainPackCtaEligible: boolean;
  leadCtaGateAllow: boolean;
  ctaDeclinedContinueSelling: boolean;
  pureInfoModeActive: boolean;
  replyMode: ReplyMode;
  domainProfile: BusinessDomainProfile;
  discoveryEngaged: boolean;
  userTurnCount: number;
  deferRecoveryAllowsCta?: boolean;
  /** Substantive narrowing turns counted in sales memory; CTA from certainty alone waits for 2+ */
  concreteFitDepth?: number;
}): { ctaReady: boolean; blockReason: string } {
  if (params.leadCtaGateAllow && (params.explicitContactOrDemo || params.explicitLeadInterest)) {
    return { ctaReady: true, blockReason: "n_a_explicit_intent_and_gate_ok" };
  }
  if (!params.leadCtaGateAllow) {
    return { ctaReady: false, blockReason: "lead_cta_gate_blocked" };
  }
  if (params.ctaDeclinedContinueSelling) {
    return {
      ctaReady: false,
      blockReason: "soft_defer_or_meta_feedback_continue_selling_no_repeat_cta",
    };
  }
  if (
    params.deferRecoveryAllowsCta &&
    params.certaintyTotal >= 5 &&
    params.domainPackCtaEligible
  ) {
    return { ctaReady: true, blockReason: "soft_defer_recovery_substantive_answer" };
  }
  if (params.pureInfoModeActive || params.replyMode === "pure_info") {
    return { ctaReady: false, blockReason: "pure_info_no_verbal_cta_yet" };
  }
  if (params.neutralAckOnly || params.userTurnType === "neutral_acknowledgment") {
    return { ctaReady: false, blockReason: "neutral_ack_not_close_readiness" };
  }
  if (params.userTurnType === "direct_info_question" || params.userTurnType === "clarification") {
    return { ctaReady: false, blockReason: "answer_first_no_verbal_cta" };
  }
  if (params.explicitContactOrDemo || params.explicitLeadInterest) {
    return { ctaReady: true, blockReason: "explicit_intent" };
  }
  if (detectCtaReadinessSignals(params.lastUserText)) {
    return { ctaReady: true, blockReason: "user_asked_next_step_or_inspection" };
  }

  const concreteFitDepth = params.concreteFitDepth ?? 0;
  /** Interest + fit + narrowing in thread — verbal/widget close waits for 3+ substantive user turns (cross-industry). */
  const thirdConcreteFitContextReady = concreteFitDepth >= 3;
  const twoFitTurnsReady = concreteFitDepth >= 2;

  const homeLike = isHomeLikeLocalServiceDomain(params.domainProfile);
  const momentum = hasLocalServiceSalesMomentum({
    lastUserText: params.lastUserText,
    microCommitmentAffirmed: params.microCommitmentAffirmed,
    certaintyTotal: params.certaintyTotal,
    discoveryEngaged: params.discoveryEngaged,
    userTurnCount: params.userTurnCount,
  });

  const painNow = detectPainOrUrgencyStatement(params.lastUserText);

  if (params.microCommitmentAffirmed && params.certaintyTotal >= 5) {
    if (!painNow && !twoFitTurnsReady) {
      return {
        ctaReady: false,
        blockReason: "micro_commitment_needs_two_substantive_fit_turns_first",
      };
    }
    if (homeLike && !momentum) {
      return {
        ctaReady: false,
        blockReason: "local_service_insufficient_momentum_for_micro_cta",
      };
    }
    return { ctaReady: true, blockReason: "micro_plus_certainty" };
  }
  if (params.certaintyTotal >= 7 && params.domainPackCtaEligible) {
    if (!thirdConcreteFitContextReady) {
      return {
        ctaReady: false,
        blockReason: "concrete_fit_depth_requires_three_context_turns",
      };
    }
    if (homeLike && !momentum && params.certaintyTotal < 8) {
      return {
        ctaReady: false,
        blockReason: "local_service_insufficient_momentum_raise_certainty_or_narrow_first",
      };
    }
    return { ctaReady: true, blockReason: "certainty_and_domain_gate" };
  }
  if (painNow && params.certaintyTotal >= 5) {
    return { ctaReady: true, blockReason: "pain_context_and_certainty" };
  }
  if (homeLike && !momentum) {
    return {
      ctaReady: false,
      blockReason: "local_service_cta_blocked_for_insufficient_momentum",
    };
  }
  return { ctaReady: false, blockReason: "cta_not_earned_yet" };
}

/** Domain follow-up after neutral ack or similar “continue” beats — no CTA. */
export function chooseBestDomainFollowUp(params: {
  domain: BusinessDomainProfile;
  replyLang: "fi" | "en";
  verifiedContextSnippet: string;
  userTurnType: UserTurnType;
}): BestDomainFollowUp {
  if (params.userTurnType === "pain_statement") {
    const fi = params.replyLang === "fi";
    const roof =
      params.domain === "roofing" ||
      params.domain === "home_services" ||
      params.domain === "renovation";
    if (roof) {
      return {
        followUpType: "roofing_pain_certainty_bridge",
        instruction: fi
          ? "Lyhyt looginen silta (ei ‘haluaisitko ilmaisen tarkastuksen’ heti): jos tilanne on akuutti, tärkeintä on yleensä selvittää katon kunto ja riskikohdat. Yksi kysymys: onko kyse jo vuodosta/kosteudesta vai ennakoiva uusiminen? Älä väitä tarkastuksesta tai hinnoista ilman KB:ta."
          : "Short logic bridge (no instant free inspection pitch): if acute, clarify condition vs leak vs preventive. One question. No invented offers.",
        whyChosen: "pain_roofing_certainty_path",
      };
    }
    return {
      followUpType: "generic_pain_narrow",
      instruction:
        params.replyLang === "fi"
          ? "Tunnista kipu lyhyesti + yksi konkreettinen kapea kysymys (A/B), sidottu VERIFIED_CONTEXTiin — ei CTA."
          : "Brief pain acknowledgment + one concrete A/B from context — no CTA.",
      whyChosen: "pain_generic_domain",
    };
  }

  const c = String(params.verifiedContextSnippet || "").toLowerCase();
  const fi = params.replyLang === "fi";
  const { domain } = params;

  const hasInspection = ctxHas(c, /\b(kuntotarkast|katon tarkast|tarkastus|katselm|inspection|survey)\b/);
  const hasRepair = ctxHas(c, /\b(korjau|korjaus|vuoto|leak|patch|fix)\b/);
  const hasRenovation = ctxHas(c, /\b(remont|uusi katt|kattoremont|re-roof|replacement)\b/);
  const hasMaintenance = ctxHas(c, /\b(huolto|maintenance|huolt)\b/);

  if (domain === "roofing" || domain === "home_services" || domain === "renovation") {
    if ((hasInspection || hasMaintenance) && (hasRenovation || hasRepair)) {
      return {
        followUpType: "roofing_kb_multi_service",
        instruction: fi
          ? 'Lyhyt silta (EI "selvä/kiitos"/"ymmärrän") + yksi kaksivaihtoehtoinen kysymys KB-teemoista: kunnon kartoitus/tarkastus vs. korjaus/remontti — tai uusi vs. korjaus. Ei CTA, ei ilmainen tarkastus -tarjous ilman että käyttäjä pyysi.'
          : "Short bridge + binary from KB (inspection vs repair vs project). No CTA.",
        whyChosen: "roofing_kb_multi_line",
      };
    }
    if (hasInspection && !hasRenovation) {
      return {
        followUpType: "roofing_inspection_vs_work",
        instruction: fi
          ? "Silta + kysymys: ensin kartoitus/tarkastus vs. jo tiedossa oleva korjaustarve — kumpi?"
          : "Bridge + inspection-first vs known repair need — binary.",
        whyChosen: "roofing_kb_inspection",
      };
    }
    return {
      followUpType: "roofing_scope_default",
      instruction: fi
        ? "Silta + kysymys: uusi katto vs. korjaus — tai vuoto/kosteus vs. ennakoiva. Helppo A/B. Ei tavoitekysymystä."
        : "Bridge + new vs repair or leak vs preventive — easy A/B.",
      whyChosen: "roofing_default",
    };
  }

  if (domain === "b2b_saas") {
    return {
      followUpType: "saas_time_vs_leads",
      instruction: fi
        ? "Silta + A/B: ajansäästö/toistuvat kysymykset vs. liidien keruu — tai tuki vs. myynti."
        : "Bridge + time vs leads or support vs sales.",
      whyChosen: "saas_domain",
    };
  }

  const websiteKb =
    domain === "agency_service" ||
    ctxHas(c, /\b(verkkosivu|website|sivusto|landing|seo)\b/);

  if (websiteKb) {
    return {
      followUpType: "website_trust_vs_leads",
      instruction: fi
        ? "Silta + A/B: uskottavampi sivu vs. enemmän yhteydenottoja — tai uusi vs. nykyisen parannus."
        : "Bridge + credibility vs leads or new vs refresh.",
      whyChosen: "website_domain",
    };
  }

  if (
    domain === "booking_service" ||
    domain === "salon" ||
    domain === "gym" ||
    domain === "healthcare" ||
    domain === "restaurant_hospitality"
  ) {
    return {
      followUpType: "booking_service_vs_flow",
      instruction: fi
        ? "Silta + kysymys: palvelu/vaihtoehdot vs. ajanvarauksen käytännöt — kaksi vaihtoehtoa, ei keksittyjä kalenterisääntöjä."
        : "Bridge + service vs booking flow — binary.",
      whyChosen: "booking_family",
    };
  }

  if (domain === "ecommerce_product") {
    return {
      followUpType: "ecom_fit_vs_fulfillment",
      instruction: fi
        ? "Silta + A/B: tuote/vaihtoehto vs. toimitus/palautus."
        : "Bridge + fit vs shipping/returns.",
      whyChosen: "ecom",
    };
  }

  return {
    followUpType: "generic_kb_grounded_ab",
    instruction: fi
      ? "Lyhyt silta (EI ‘Selvä, kiitos’ / ‘Ymmärrän.’ / ‘Hyvä, aloitetaan siitä’) + yksi A/B jota VERIFIED_CONTEXT tukee — ei tavoitekysymystä, ei CTA."
      : "Short bridge (no hollow ‘Thanks / I understand / let’s start there’) + one KB-grounded A/B — no goal coaching, no CTA.",
    whyChosen: "generic_fallback",
  };
}

export type CtaDeferralRecoveryReason =
  | "none"
  | "sales_meta"
  | "soft_deferral_after_valid_cta"
  | "soft_deferral_after_too_early_cta";

/** After soft “not yet” to a suggested next step, or sales meta-feedback — never passive CS exit. */
export function chooseContinueSellingAfterDeferral(params: {
  domain: BusinessDomainProfile;
  replyLang: "fi" | "en";
  salesMetaFeedback: boolean;
  recoveryReason: CtaDeferralRecoveryReason;
}): BestDomainFollowUp {
  const fi = params.replyLang === "fi";
  const roof =
    params.domain === "roofing" ||
    params.domain === "home_services" ||
    params.domain === "renovation";

  if (params.salesMetaFeedback || params.recoveryReason === "sales_meta") {
    return {
      followUpType: "sales_meta_take_control",
      instruction: fi
        ? "Käyttäjä haluaa aktiivisempaa myyntiä — älä puolustaudu (‘emme myy suoraan’). Ota kontrolli: lyhyt tunnustus + yksi terävä kapea kysymys (akuutti vs ennakoiva / uusi vs korjaus / vuoto vs ikä vs kohde). Ei samaa tarkastus-CTA:ta uudestaan tällä vuorolla."
        : "User wants stronger progression — don’t get defensive. Take control: brief acknowledgment + one sharp narrowing question. Do not repeat the same inspection/CTA offer this turn.",
      whyChosen: "sales_meta_feedback_realign",
    };
  }

  if (roof && params.recoveryReason === "soft_deferral_after_too_early_cta") {
    return {
      followUpType: "roofing_cta_too_early_recovery",
      instruction: fi
        ? "CTA tuli liian aikaisin — älä rangaise passiivisuudella. ÄLÄ: ‘olen täällä jos tarvitset’, ‘kysy myöhemmin’, pehmeä lopetus. Ota askel taaksepäin: lyhyt ‘totta kai’ / ‘ei ongelmaa’ + yksi tilannetta selventävä kysymys (uusi vs korjaus / akuutti vs ennakoiva / vuoto vs ikä vs koko katon uusiminen). Ei tarkastustarjousta uudelleen nyt."
        : "CTA was premature — do not go passive. NO ‘I’m here if you need’ or soft close. Step back: brief acknowledgment + one situation-narrowing question. No inspection offer again this turn.",
      whyChosen: "roofing_too_early_cta_recovery",
    };
  }

  if (roof) {
    return {
      followUpType: "roofing_soft_cta_defer",
      instruction: fi
        ? "‘En vielä’ = ei lopeta myyntiä. EHDOTON KIELTO: ‘ymmärrän… olen täällä apuna’, ‘jos sinulla on kysymyksiä myöhemmin’, pehmeä lopetus. Aloita napakasti (esim. ‘Totta kai’ / ‘Ei ongelmaa’) + yksi eteenpäin vievä kysymys: suunnittelu vs korjaus / akuutti vs ennakoiva / vuoto vs ikä vs yleinen kunto. Ei uutta ilmaista tarkastusta tällä kierroksella."
        : "‘Not yet’ is not a stop — FORBIDDEN: passive CS sign-off, ‘ask later’, conversation soft-close. Open sharp + one forward question (plan vs fix, acute vs preventive). No free inspection repeat this turn.",
      whyChosen: "roofing_not_yet_continue",
    };
  }

  return {
    followUpType: "generic_soft_cta_defer",
    instruction: fi
      ? "Ei passiivista lopetusta (‘olen täällä…’, ‘voinko auttaa muulla tavalla’). Lyhyt tunnistus (EI ‘Selvä, kiitos’ / ‘Hyvä, aloitetaan siitä’) + yksi kapea kysymys (laajuus, kiire, kohde, käyttö) — momentum ei nollaannu; outcome uudestaan pian kun vastaus antaa tilaa. Ei samaa CTA:ta heti."
      : "No passive wrap-up or generic CS offers. Brief ack (no hollow ‘Thanks / let’s start there’) + one narrowing question (scope, urgency, use case). Momentum continues — outcome can return soon after a solid answer. Do not repeat the same CTA immediately.",
    whyChosen: "generic_soft_defer_continue",
  };
}

export type OrchestrationPack = {
  userTurnType: UserTurnType;
  salesStage: SalesStageLabel;
  answerFirstRequired: boolean;
  answerFirstReason: string;
  offTopic: boolean;
  ctaReadiness: { ctaReady: boolean; blockReason: string };
  /** Local-service CTA momentum (roofing / home_services / renovation). */
  ctaMomentum: { homeLike: boolean; hasMomentum: boolean };
  deferralRecoveryReason: CtaDeferralRecoveryReason;
  followUp: BestDomainFollowUp | null;
  followUpContext: "none" | "neutral_continue" | "pain" | "cta_defer";
  fineTuningBlock: string;
};

export function buildChatTurnOrchestrationPack(params: {
  lastUserText: string;
  turnIntent: ChatTurnIntent;
  replyMode: ReplyMode;
  replyLang: "fi" | "en";
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  neutralContinueEligible: boolean;
  verifiedContextSnippet: string;
  domainProfile: BusinessDomainProfile;
  certaintyTotal: number;
  microCommitmentAffirmed: boolean;
  domainPackCtaEligible: boolean;
  leadCtaGateAllow: boolean;
  kbContextChars: number;
  salesMetaFeedbackDetected: boolean;
  discoveryEngaged: boolean;
  userTurnCount: number;
  deferralRecoveryReason: CtaDeferralRecoveryReason;
  deferRecoveryAllowsCta?: boolean;
  concreteFitDepth?: number;
}): OrchestrationPack {
  const offTopic = detectOffTopicUserMessage(params.lastUserText, {
    kbContextChars: params.kbContextChars,
  });

  const ctaDeclinedContinueSelling = params.replyMode === "cta_declined_continue_selling";

  const userTurnType: UserTurnType = ctaDeclinedContinueSelling
    ? "cta_continue_selling"
    : classifyUserTurn({
        lastUserText: params.lastUserText,
        turnIntent: params.turnIntent,
        greetingModeActive: params.greetingModeActive,
        pureInfoModeActive: params.pureInfoModeActive,
        userCorrectionActive: params.userCorrectionActive,
        confusionRecoveryActive: params.confusionRecoveryActive,
        explicitLeadInterest: params.explicitLeadInterest,
        offTopicDetected: offTopic,
      });

  const { required: answerFirstRequired, reason: answerFirstReason } = computeAnswerFirstObligation({
    userTurnType,
    pureInfoModeActive: params.pureInfoModeActive,
  });

  const salesStage = mapReplyModeToSalesStage(params.replyMode);

  const neutralAckOnly = userTurnType === "neutral_acknowledgment";

  const homeLikeMomentum = isHomeLikeLocalServiceDomain(params.domainProfile);
  const hasSalesMomentum = hasLocalServiceSalesMomentum({
    lastUserText: params.lastUserText,
    microCommitmentAffirmed: params.microCommitmentAffirmed,
    certaintyTotal: params.certaintyTotal,
    discoveryEngaged: params.discoveryEngaged,
    userTurnCount: params.userTurnCount,
  });

  const ctaReadiness = computeOrchestratedCtaReadiness({
    lastUserText: params.lastUserText,
    explicitContactOrDemo: params.explicitContactOrDemo,
    explicitLeadInterest: params.explicitLeadInterest,
    neutralAckOnly,
    userTurnType,
    certaintyTotal: params.certaintyTotal,
    microCommitmentAffirmed: params.microCommitmentAffirmed,
    domainPackCtaEligible: params.domainPackCtaEligible,
    leadCtaGateAllow: params.leadCtaGateAllow,
    ctaDeclinedContinueSelling,
    pureInfoModeActive: params.pureInfoModeActive,
    replyMode: params.replyMode,
    domainProfile: params.domainProfile,
    discoveryEngaged: params.discoveryEngaged,
    userTurnCount: params.userTurnCount,
    deferRecoveryAllowsCta: params.deferRecoveryAllowsCta,
    concreteFitDepth: params.concreteFitDepth,
  });

  let followUp: BestDomainFollowUp | null = null;
  let followUpContext: "none" | "neutral_continue" | "pain" | "cta_defer" = "none";

  if (ctaDeclinedContinueSelling) {
    followUp = chooseContinueSellingAfterDeferral({
      domain: params.domainProfile,
      replyLang: params.replyLang,
      salesMetaFeedback: params.salesMetaFeedbackDetected,
      recoveryReason: params.deferralRecoveryReason,
    });
    followUpContext = "cta_defer";
  } else if (userTurnType === "pain_statement") {
    followUp = chooseBestDomainFollowUp({
      domain: params.domainProfile,
      replyLang: params.replyLang,
      verifiedContextSnippet: params.verifiedContextSnippet,
      userTurnType: "pain_statement",
    });
    followUpContext = "pain";
  } else if (params.neutralContinueEligible && userTurnType === "neutral_acknowledgment") {
    followUp = chooseBestDomainFollowUp({
      domain: params.domainProfile,
      replyLang: params.replyLang,
      verifiedContextSnippet: params.verifiedContextSnippet,
      userTurnType: "neutral_acknowledgment",
    });
    followUpContext = "neutral_continue";
  }

  const offTopicInstruction = offTopic
    ? params.replyLang === "fi"
      ? "OFF_TOPIC: vastaa max 1 lause — en voi auttaa yleisessä trivia/sää/politiikassa. Ohjaa lyhyesti takaisin siihen, miten yritys voi auttaa (VERIFIED_CONTEXT). Ei keksittyjä faktoja."
      : "OFF_TOPIC: one sentence — stay on what this business offers per VERIFIED_CONTEXT; no trivia. No invented facts."
    : "";

  const followLine = followUp
    ? `follow_up(${followUp.followUpType}): ${followUp.instruction}`
    : "";

  const fineTuningBlock = [
    `turn=${userTurnType} stage=${salesStage} answer_first=${answerFirstRequired ? "yes" : "no"} (${answerFirstReason})`,
    `cta=${ctaReadiness.ctaReady ? "ready" : "blocked"} (${ctaReadiness.blockReason}) domain=${params.domainProfile}`,
    ctaDeclinedContinueSelling
      ? `deferral: one forward step, no passive close, no same CTA again (${params.deferralRecoveryReason})`
      : "",
    offTopic ? `off_topic: ${offTopicInstruction}` : "",
    followLine,
  ]
    .filter(Boolean)
    .join("\n");

  return {
    userTurnType,
    salesStage,
    answerFirstRequired,
    answerFirstReason,
    offTopic,
    ctaReadiness,
    ctaMomentum: { homeLike: homeLikeMomentum, hasMomentum: hasSalesMomentum },
    deferralRecoveryReason: params.deferralRecoveryReason,
    followUp,
    followUpContext,
    fineTuningBlock,
  };
}

/** Dev-only: one line, canonical mode + outcome signals. */
export function formatCanonicalChatDecisionLine(p: {
  canonicalReplyMode: string;
  why: string;
  leadAttempted: string;
  leadSaved: string;
  ctaReady: string;
  ctaBlockReason: string;
  rewriteUsed: string;
}): string {
  return `[chat/public] canonical_reply_mode=${p.canonicalReplyMode} why=${p.why} lead_attempted=${p.leadAttempted} lead_saved=${p.leadSaved} cta_ready=${p.ctaReady} cta_block_reason=${p.ctaBlockReason} rewrite_used=${p.rewriteUsed}`;
}
