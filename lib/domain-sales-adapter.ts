/**
 * Separates universal Straight Line pacing (handled elsewhere) from domain-tuned
 * wording hints. All domain claims in user-visible replies must still come from
 * VERIFIED_CONTEXT — these helpers only steer question/bridge *shape*.
 */

import type { ReplyMode } from "@/lib/reply-mode";
import {
  isNeutralAcknowledgmentOnly,
  isWeakAffirmativeOnly,
} from "@/lib/greeting-detection";
import {
  hasLocalServiceSalesMomentum,
  isHomeLikeLocalServiceDomain,
} from "@/lib/local-service-cta-momentum";

export type BusinessDomainProfile =
  | "roofing"
  | "home_services"
  | "renovation"
  | "legal"
  | "healthcare"
  | "salon"
  | "gym"
  | "ecommerce_product"
  | "b2b_saas"
  | "agency_service"
  | "real_estate"
  | "automotive"
  | "restaurant_hospitality"
  | "local_lead_service"
  | "booking_service"
  | "generic_service";

function norm(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DOMAIN_ORDER: BusinessDomainProfile[] = [
  "roofing",
  "home_services",
  "renovation",
  "legal",
  "healthcare",
  "salon",
  "gym",
  "ecommerce_product",
  "b2b_saas",
  "agency_service",
  "real_estate",
  "automotive",
  "restaurant_hospitality",
  "booking_service",
  "local_lead_service",
  "generic_service",
];

/**
 * Lightweight keyword scoring over KB/context + profile fields (no ML).
 */
export function inferBusinessDomainProfile(params: {
  contextSnippet: string;
  productName?: string;
  mainOutcome?: string;
  targetAudience?: string;
  productTypeHint?: string;
}): { profile: BusinessDomainProfile; reason: string } {
  const blob = norm(
    `${params.contextSnippet} ${params.productName || ""} ${params.mainOutcome || ""} ${params.targetAudience || ""} ${params.productTypeHint || ""}`
  );

  const score: Partial<Record<BusinessDomainProfile, number>> = {};

  const add = (k: BusinessDomainProfile, n: number) => {
    score[k] = (score[k] || 0) + n;
  };

  if (/\b(katto|roof|vesikate|kattoremont|tiili|pelti|vuoto|vuotaa|rännit|kourut)\b/.test(blob)) {
    add("roofing", 6);
    add("home_services", 2);
  }
  if (/\b(remont|renovat|urakoi|rakent|laajenn|kylpyhuone|keittiöremont)\b/.test(blob)) {
    add("renovation", 5);
    add("home_services", 3);
  }
  if (/\b(sähkö|putk|ilmalämp|lämmity|huolto koti|kotipalvel|siivouspalvel)\b/.test(blob)) {
    add("home_services", 5);
    add("local_lead_service", 2);
  }
  if (/\b(lakimies|asianaj|oikeud|legal|lawyer|attorney|sopimus|riita)\b/.test(blob)) {
    add("legal", 7);
  }
  if (/\b(lääkäri|terveys|klinik|sairaala|doctor|clinic|potilas|hoito)\b/.test(blob)) {
    add("healthcare", 7);
  }
  if (/\b(kampaamo|parturi|kauneus|kosmet|kynsi|hius|salon|spa)\b/.test(blob)) {
    add("salon", 7);
    add("booking_service", 2);
  }
  if (/\b(kuntosal|gym|fitness|pt\b|personal trainer|jäsenyys|treeni)\b/.test(blob)) {
    add("gym", 7);
    add("booking_service", 2);
  }
  if (/\b(verkkokaup|ecommerce|sku|tuote|varasto|ostoskori|toimitus|palautus|takuu)\b/.test(blob)) {
    add("ecommerce_product", 6);
  }
  if (/\b(saas|software|api|dashboard|workspace|tilaus\b|subscription|integraatio)\b/.test(blob)) {
    add("b2b_saas", 6);
  }
  if (/\b(mainostoimisto|agency|verkkosivu projekti|brändi|seo\b|some)\b/.test(blob)) {
    add("agency_service", 5);
  }
  if (/\b(asunto|kiinteist|myynti asunto|vuokra|real estate|property)\b/.test(blob)) {
    add("real_estate", 6);
  }
  if (/\b(auto|autoliik|huoltoasema|renkaat|leasing|vehicle|car dealer)\b/.test(blob)) {
    add("automotive", 6);
  }
  if (/\b(ravintol|kahvil|catering|menu|pöytävaraus|hospitality)\b/.test(blob)) {
    add("restaurant_hospitality", 6);
    add("booking_service", 2);
  }
  if (/\b(varaa aika|ajanvaraus|booking|calendar slot|demo call)\b/.test(blob)) {
    add("booking_service", 4);
  }
  if (/\b(sähköpost|liidi|lead|b2b|myynti|asiakaspalvelu)\b/.test(blob) && !score.b2b_saas) {
    add("local_lead_service", 3);
  }

  let best: BusinessDomainProfile = "generic_service";
  let bestScore = 0;
  for (const k of DOMAIN_ORDER) {
    const v = score[k] || 0;
    if (v > bestScore) {
      bestScore = v;
      best = k;
    }
  }

  const reason =
    bestScore > 0 ? `keyword_score_${bestScore}_on_${best}` : "no_domain_keywords_fallback_generic_service";

  return { profile: best, reason };
}

export type DomainPainCategory =
  | "waterproofing_sealing"
  | "leak_active"
  | "preventive_maintenance"
  | "general_condition"
  | "time_workload"
  | "lead_capture"
  | "product_fit"
  | "booking_fit"
  | "legal_matter_type"
  | "health_symptom_timing"
  | "unknown";

export function inferDomainPainCategory(params: {
  lastUserText: string;
  domain: BusinessDomainProfile;
}): { category: DomainPainCategory; reason: string } {
  const t = norm(params.lastUserText);

  if (
    /\b(vuot|vuoto|läik|koste|vesi sisään|water damage|leak)\b/.test(t)
  ) {
    return { category: "leak_active", reason: "leak_or_moisture_language" };
  }
  if (/\b(vedenkest|tiiviys|sääsuoj|ulkosää|weatherproof)\b/.test(t)) {
    return { category: "waterproofing_sealing", reason: "waterproofing_language" };
  }
  if (/\b(ennalta|ehkäis|huolto|kunnossap|ikä|vanha|käyttöik)\b/.test(t)) {
    return { category: "preventive_maintenance", reason: "preventive_or_age_language" };
  }
  if (/\b(kunto|koko katt|yleis|laajuus)\b/.test(t)) {
    return { category: "general_condition", reason: "general_condition_language" };
  }
  if (/\b(aikaa|kiire|manual|käsityö|toistuv|liid|lead)\b/.test(t)) {
    if (/\b(liid|lead|yhteydenotto)\b/.test(t))
      return { category: "lead_capture", reason: "lead_language" };
    return { category: "time_workload", reason: "time_workload_language" };
  }
  if (params.domain === "legal" && /\b(sopimus|riita|neuvo|case)\b/.test(t)) {
    return { category: "legal_matter_type", reason: "legal_context" };
  }
  if (params.domain === "healthcare" && /\b(kipu|oire|vaiva|aika)\b/.test(t)) {
    return { category: "health_symptom_timing", reason: "health_context" };
  }
  if (params.domain === "ecommerce_product" && /\b(koko|sopiv|toimitus|palautus)\b/.test(t)) {
    return { category: "product_fit", reason: "ecom_context" };
  }
  if (
    params.domain === "booking_service" ||
    params.domain === "salon" ||
    params.domain === "gym"
  ) {
    if (/\b(aika|varaus|sopiva|ensi viikko)\b/.test(t))
      return { category: "booking_fit", reason: "booking_context" };
  }

  return { category: "unknown", reason: "no_category_match" };
}

export type DomainNarrowingPick = {
  type: string;
  instruction: string;
};

/** Practical narrowing lines — model paraphrases; must still ground product facts in VERIFIED_CONTEXT. */
export function chooseDomainSpecificNarrowingQuestion(params: {
  domain: BusinessDomainProfile;
  painCategory: DomainPainCategory;
  replyLang: "fi" | "en";
}): DomainNarrowingPick {
  const { domain, painCategory, replyLang } = params;
  const fi = (): DomainNarrowingPick => {
    if (domain === "roofing" || domain === "home_services" || domain === "renovation") {
      if (painCategory === "waterproofing_sealing" || painCategory === "leak_active") {
        return {
          type: "roofing_acute_vs_prevent",
          instruction:
            "Kysy käytännön tarkennus: vuotaako jo / onko kosteus näkyvää VAI ennaltaehkäisevä tarve? Tai: onko ongelma tietyssä kohdassa vai katon yleinen kunto? EI: “mikä on tavoite?”",
        };
      }
      return {
        type: "roofing_scope_urgency",
        instruction:
          "Kysy: omakotitalo / rivi / mökki / muu? Ja: onko kyseessä akuutti tilanne vai suunniteltu urakka? EI abstrakti tavoitekysymys.",
      };
    }
    if (domain === "b2b_saas" || domain === "agency_service") {
      return {
        type: "saas_time_vs_leads_or_repeat",
        instruction:
          "Kysy: tuleeko paljon samoja kysymyksiä sivujen kautta VAI onko isompi kipu ajankäyttö vs liidien talteenotto? Lyhyt A/B.",
      };
    }
    if (domain === "ecommerce_product") {
      return {
        type: "ecom_discovery_vs_speed",
        instruction:
          "Kysy: onko tärkeämpää että asiakas löytää oikean tuotteen nopeasti VAI saa nopean vastauksen ennen ostoa? Lyhyt A/B.",
      };
    }
    if (
      domain === "booking_service" ||
      domain === "salon" ||
      domain === "gym" ||
      domain === "healthcare"
    ) {
      return {
        type: "booking_timing_volume",
        instruction:
          "Kysy: kuinka usein tämä tarve toistuu ja milloin seuraava sopiva aika olisi (bez väittämättä kalentereista)? Tai: yksi käytännön tarkennus palvelun laajuudesta.",
      };
    }
    if (domain === "legal") {
      return {
        type: "legal_scope_timeline",
        instruction:
          "Kysy yksi käytännön rajaus: yksityis- vai yritysasia, ja onko kyse aikataulullisesti kiireellinen — ilman oikeudellista neuvontaa chatissa.",
      };
    }
    if (domain === "local_lead_service") {
      return {
        type: "local_scope_property",
        instruction:
          "Kysy: minkä tyyppinen kohde (koti / toimitila / muu) ja onko tarve kiireellinen vai arvioitavaksi? Konkreettisesti, ei “tavoite”.",
      };
    }
    return {
      type: "generic_practical_ab",
      instruction:
        "Kysy yksi lyhyt A/B tai tilannekysymys tästä palvelusta — ei geneerinen tavoite- tai konsulttikysymys.",
    };
  };
  const en = (): DomainNarrowingPick => {
    if (domain === "roofing" || domain === "home_services" || domain === "renovation") {
      if (painCategory === "waterproofing_sealing" || painCategory === "leak_active") {
        return {
          type: "roofing_acute_vs_prevent",
          instruction:
            "Ask: active leak / visible moisture NOW vs preventive upgrade? Or: localized issue vs overall roof condition? NOT “what’s your goal?”",
        };
      }
      return {
        type: "roofing_scope_urgency",
        instruction:
          "Ask: property type (house / cabin / other) and is this urgent or planned? No abstract goal coaching.",
      };
    }
    if (domain === "b2b_saas" || domain === "agency_service") {
      return {
        type: "saas_time_vs_leads_or_repeat",
        instruction:
          "Ask: lots of repeat questions from the site vs bigger pain on time vs capturing leads — short A/B.",
      };
    }
    if (domain === "ecommerce_product") {
      return {
        type: "ecom_discovery_vs_speed",
        instruction:
          "Ask: more important to find the right product fast vs quick pre-purchase answers? Short A/B.",
      };
    }
    if (
      domain === "booking_service" ||
      domain === "salon" ||
      domain === "gym" ||
      domain === "healthcare"
    ) {
      return {
        type: "booking_timing_volume",
        instruction:
          "Ask one practical constraint: how often / rough timing — without inventing calendar rules.",
      };
    }
    if (domain === "legal") {
      return {
        type: "legal_scope_timeline",
        instruction:
          "Ask one practical scope line: individual vs business, and rough urgency — no legal advice in chat.",
      };
    }
    if (domain === "local_lead_service") {
      return {
        type: "local_scope_property",
        instruction:
          "Ask: property or job type + urgent vs estimate pass — concrete, not “your goals”.",
      };
    }
    return {
      type: "generic_practical_ab",
      instruction:
        "Ask one short A/B tied to this service — not generic goal discovery.",
    };
  };
  return replyLang === "fi" ? fi() : en();
}

/**
 * After “what services do you offer?” — priority: new vs repair → property type → … (roofing / home service).
 * Model paraphrases; must still ground claims in VERIFIED_CONTEXT.
 */
export function narrowingInstructionAfterServicesQuestion(params: {
  domain: BusinessDomainProfile;
  replyLang: "fi" | "en";
}): string {
  const roofLike =
    params.domain === "roofing" ||
    params.domain === "home_services" ||
    params.domain === "renovation";
  if (roofLike) {
    return params.replyLang === "fi"
      ? "Esimerkkimuoto: uuden katon uusiminen vs jonkin ongelman korjaus — tai omakotitalo vs mökki jos jo ilmeni laajuus."
      : "Shape like: full replacement vs repair/specific issue — or house vs cabin if scope unclear.";
  }
  if (params.domain === "local_lead_service" || params.domain === "booking_service") {
    return params.replyLang === "fi"
      ? "Kysy kohteen/tilanteen tyyppiä tai kiireellisyyttä — lyhyt A/B."
      : "Ask property/job type or urgency — short A/B.";
  }
  return params.replyLang === "fi"
    ? "Yksi käytännön kavennus (laajuus, kohde, käyttötarkoitus) — ei abstrakti tavoite."
    : "One practical scope/property/use narrowing — not abstract goals.";
}

export type DomainBridgePick = {
  bridgeType: string;
  instruction: string;
};

export function buildDomainSpecificCertaintyBridge(params: {
  domain: BusinessDomainProfile;
  painCategory: DomainPainCategory;
  replyLang: "fi" | "en";
}): DomainBridgePick {
  const { domain, painCategory, replyLang } = params;
  if (domain === "roofing" || domain === "home_services") {
    if (painCategory === "waterproofing_sealing" || painCategory === "leak_active") {
      return replyLang === "fi"
        ? {
            bridgeType: "roofing_risk_mapping",
            instruction:
              "Sido loogisesti: vedenkestävyyden kannalta oleellista on missä riski on suurin ja onko kyse jo tapahtuvasta kosteudesta — yksi lause, ei materiaali-/takuu-väitteitä ilman KB:ta.",
          }
        : {
            bridgeType: "roofing_risk_mapping",
            instruction:
              "Tie logically: where risk concentrates and whether moisture is already present — one sentence; no material/warranty claims without KB.",
          };
    }
    return replyLang === "fi"
      ? {
          bridgeType: "roofing_general_fit",
          instruction:
            "Yksi lause: kunto ja käyttökonteksti vaikuttavat siihen, miten urakka kannattaa lähestyä — ei keksittyjä materiaalilupauksia.",
        }
      : {
          bridgeType: "roofing_general_fit",
          instruction:
            "One sentence: condition + context shape how to approach the job — no invented material claims.",
        };
  }
  if (domain === "b2b_saas" || domain === "agency_service") {
    return replyLang === "fi"
      ? {
          bridgeType: "saas_repeat_work",
          instruction:
            "Yksi lause: jos sama työ toistuu, hyöty tulee yleensä siitä että se poistuu käsityöstä — ei feature-listaa.",
        }
      : {
          bridgeType: "saas_repeat_work",
          instruction:
            "One sentence: repeat work usually wins when it’s taken off manual plates — no feature dump.",
        };
  }
  if (domain === "ecommerce_product") {
    return replyLang === "fi"
      ? {
          bridgeType: "ecom_clarity",
          instruction:
            "Yksi lause: ostopolun katkonnut kohta on yleensä epäselvyys (koko/toimitus/käyttö) — vain jos käyttäjän viesti tukee.",
        }
      : {
          bridgeType: "ecom_clarity",
          instruction:
            "One sentence: friction is often uncertainty (fit/shipping/usage) — only if user hinted that.",
        };
  }
  if (domain === "booking_service" || domain === "salon" || domain === "gym") {
    return replyLang === "fi"
      ? {
          bridgeType: "booking_reduce_friction",
          instruction:
            "Yksi lause: varauksissa hyöty on usein selkeämpi seuraava askel ilman turhaa edestakaisin — ei väitä kalenterisäännöistä.",
        }
      : {
          bridgeType: "booking_reduce_friction",
          instruction:
            "One sentence: bookings improve with a clearer next step — don’t invent scheduling rules.",
        };
  }
  return replyLang === "fi"
    ? {
        bridgeType: "generic_logic_relief",
        instruction:
          "Yksi looginen piste + yksi käytännön helpotus, sidottu käyttäjän sanoihin — ei geneerinen ‘parantaa kokemusta’.",
      }
    : {
        bridgeType: "generic_logic_relief",
        instruction:
          "One logical point + one practical relief tied to their words — not generic ‘improve experience’.",
      };
}

export type DomainCTAResult = {
  domainCTAEligible: boolean;
  whyDomainCTABlocked: string;
};

/** Mirrors chat-turn pain/urgency shortcut so domain_cta_ok stays aligned with orchestrator. */
function hasUrgentPainOrLeakSignal(lastUserText: string): boolean {
  const t = norm(lastUserText);
  if (t.length > 220) return false;
  return /\b(akuutti|kiire|heti|vuot|vuoto|koste|kosteus|hätä|urgent|asap|leak|water damage|tarvitsen apua|quickly)\b/i.test(
    t
  );
}

/**
 * Domain-aware CTA gate: structure must be earned; pairs with universal hold/micro rules.
 */
export function shouldAskDomainCTANow(params: {
  domain: BusinessDomainProfile;
  painCategory: DomainPainCategory;
  lastUserText: string;
  microCommitmentAffirmed: boolean;
  certaintyTotal: number;
  holdOneTurnBeforeCta: boolean;
  postLeadWrapUpMode: boolean;
  explicitContactOrDemo: boolean;
  explicitLeadInterest: boolean;
  replyMode: ReplyMode;
  discoveryEngaged: boolean;
  userTurnCount: number;
  /** Same counter as sales memory / orchestrator — blocks verbal domain CTA until 2+ substantive turns */
  concreteFitDepth?: number;
  deferRecoveryAllowsCta?: boolean;
}): DomainCTAResult {
  if (params.postLeadWrapUpMode) {
    return { domainCTAEligible: false, whyDomainCTABlocked: "post_lead_wrap_up" };
  }
  if (params.explicitContactOrDemo || params.explicitLeadInterest) {
    return { domainCTAEligible: true, whyDomainCTABlocked: "n/a_explicit_intent" };
  }
  if (params.holdOneTurnBeforeCta) {
    return { domainCTAEligible: false, whyDomainCTABlocked: "universal_hold_bridge_first" };
  }
  if (params.replyMode === "pure_info") {
    return { domainCTAEligible: false, whyDomainCTABlocked: "pure_info_no_inspection_cta_in_domain_hint" };
  }
  if (
    !params.microCommitmentAffirmed &&
    (isNeutralAcknowledgmentOnly(params.lastUserText) ||
      isWeakAffirmativeOnly(params.lastUserText))
  ) {
    return {
      domainCTAEligible: false,
      whyDomainCTABlocked: "neutral_or_weak_ack_no_domain_cta",
    };
  }

  const t = norm(params.lastUserText);
  const homeLike =
    params.domain === "roofing" ||
    params.domain === "home_services" ||
    params.domain === "renovation";

  if (
    isHomeLikeLocalServiceDomain(params.domain) &&
    !hasLocalServiceSalesMomentum({
      lastUserText: params.lastUserText,
      microCommitmentAffirmed: params.microCommitmentAffirmed,
      certaintyTotal: params.certaintyTotal,
      discoveryEngaged: params.discoveryEngaged,
      userTurnCount: params.userTurnCount,
    })
  ) {
    return {
      domainCTAEligible: false,
      whyDomainCTABlocked: "local_service_need_situation_momentum_before_domain_cta",
    };
  }

  if (homeLike) {
    const hasUrgencyOrScope =
      /\b(vuot|koste|akut|kiire|heti|ensi viik|ennaltaehkäis|mökki|omakot|kohdassa|yleis)\b/.test(
        t
      ) || params.painCategory === "leak_active";
    if (
      (params.painCategory === "waterproofing_sealing" ||
        params.painCategory === "preventive_maintenance") &&
      !hasUrgencyOrScope &&
      !params.microCommitmentAffirmed &&
      params.certaintyTotal < 6
    ) {
      return {
        domainCTAEligible: false,
        whyDomainCTABlocked: "roofing_need_acute_vs_prevent_or_scope_first",
      };
    }
  }

  if (!params.microCommitmentAffirmed && params.certaintyTotal < 7) {
    return {
      domainCTAEligible: false,
      whyDomainCTABlocked: "need_micro_or_certainty_for_domain_cta",
    };
  }

  if (
    params.deferRecoveryAllowsCta &&
    params.certaintyTotal >= 5 &&
    (params.concreteFitDepth ?? 0) >= 2
  ) {
    return { domainCTAEligible: true, whyDomainCTABlocked: "n/a_defer_recovery" };
  }

  const depth = params.concreteFitDepth;
  if (
    depth != null &&
    depth < 3 &&
    !params.microCommitmentAffirmed &&
    !hasUrgentPainOrLeakSignal(params.lastUserText)
  ) {
    return {
      domainCTAEligible: false,
      whyDomainCTABlocked: "concrete_fit_wait_third_context_turn",
    };
  }

  return { domainCTAEligible: true, whyDomainCTABlocked: "n/a_domain_ok" };
}

export function mapReplyModeToUniversalStage(replyMode: ReplyMode): string {
  switch (replyMode) {
    case "greeting":
      return "open";
    case "pure_info":
    case "discovery":
      return "understand_clarify";
    case "certainty_build":
    case "pain_clarification":
      return "build_certainty";
    case "objection_handling":
      return "handle_uncertainty";
    case "cta_declined_continue_selling":
      return "continue_after_soft_defer";
    case "strict_lead_questions":
    case "lead_capture":
      return "advance_close";
    case "post_lead":
      return "post_close";
    case "lead_declined":
      return "recover_momentum";
    case "user_correction":
    case "confusion_recovery":
      return "recover_clarity";
    default:
      return "work_thread";
  }
}

export function inferDomainStage(params: {
  holdOneTurnBeforeCta: boolean;
  microCommitmentAffirmed: boolean;
  painCategory: DomainPainCategory;
  postLeadWrapUpMode: boolean;
}): string {
  if (params.postLeadWrapUpMode) return "post_close_domain";
  if (params.holdOneTurnBeforeCta) return "domain_narrow_or_bridge";
  if (params.painCategory !== "unknown" && !params.microCommitmentAffirmed) {
    return "domain_pain_to_relevance";
  }
  if (params.microCommitmentAffirmed) return "domain_ready_for_next_step";
  return "domain_explore";
}

export type DomainSalesRuntimePack = {
  inferredDomainProfile: BusinessDomainProfile;
  inferredDomainProfileReason: string;
  chosenPainCategory: DomainPainCategory;
  chosenPainCategoryReason: string;
  chosenNarrowingQuestionType: string;
  chosenCertaintyBridgeType: string;
  domainCTAEligible: boolean;
  whyDomainCTABlocked: string;
  domainClaimSource: "verified_context_only";
  universalStage: string;
  domainStage: string;
  fineTuningBlock: string;
};

export function buildDomainSalesRuntimePack(params: {
  contextSnippet: string;
  productName?: string;
  mainOutcome?: string;
  targetAudience?: string;
  productTypeHint?: string;
  lastUserText: string;
  replyLang: "fi" | "en";
  replyMode: ReplyMode;
  microCommitmentAffirmed: boolean;
  certaintyTotal: number;
  holdOneTurnBeforeCta: boolean;
  postLeadWrapUpMode: boolean;
  explicitContactOrDemo: boolean;
  explicitLeadInterest: boolean;
  discoveryEngaged: boolean;
  userTurnCount: number;
  concreteFitDepth?: number;
  deferRecoveryAllowsCta?: boolean;
}): DomainSalesRuntimePack {
  const { profile, reason: profileReason } = inferBusinessDomainProfile({
    contextSnippet: params.contextSnippet,
    productName: params.productName,
    mainOutcome: params.mainOutcome,
    targetAudience: params.targetAudience,
    productTypeHint: params.productTypeHint,
  });

  const { category: painCategory, reason: painReason } = inferDomainPainCategory({
    lastUserText: params.lastUserText,
    domain: profile,
  });

  const narrow = chooseDomainSpecificNarrowingQuestion({
    domain: profile,
    painCategory,
    replyLang: params.replyLang,
  });

  const bridge = buildDomainSpecificCertaintyBridge({
    domain: profile,
    painCategory,
    replyLang: params.replyLang,
  });

  const cta = shouldAskDomainCTANow({
    domain: profile,
    painCategory,
    lastUserText: params.lastUserText,
    microCommitmentAffirmed: params.microCommitmentAffirmed,
    certaintyTotal: params.certaintyTotal,
    holdOneTurnBeforeCta: params.holdOneTurnBeforeCta,
    postLeadWrapUpMode: params.postLeadWrapUpMode,
    explicitContactOrDemo: params.explicitContactOrDemo,
    explicitLeadInterest: params.explicitLeadInterest,
    replyMode: params.replyMode,
    discoveryEngaged: params.discoveryEngaged,
    userTurnCount: params.userTurnCount,
    concreteFitDepth: params.concreteFitDepth,
    deferRecoveryAllowsCta: params.deferRecoveryAllowsCta,
  });

  const universalStage = mapReplyModeToUniversalStage(params.replyMode);
  const domainStage = inferDomainStage({
    holdOneTurnBeforeCta: params.holdOneTurnBeforeCta,
    microCommitmentAffirmed: params.microCommitmentAffirmed,
    painCategory,
    postLeadWrapUpMode: params.postLeadWrapUpMode,
  });

  const fineTuningBlock = `DOMAIN_HINT: ${profile} | narrow_q: ${narrow.instruction.replace(/\s+/g, " ").trim().slice(0, 160)} | domain_cta_ok: ${cta.domainCTAEligible ? "yes" : "no"} | industry_facts: verified_context_only`.trim();

  return {
    inferredDomainProfile: profile,
    inferredDomainProfileReason: profileReason,
    chosenPainCategory: painCategory,
    chosenPainCategoryReason: painReason,
    chosenNarrowingQuestionType: narrow.type,
    chosenCertaintyBridgeType: bridge.bridgeType,
    domainCTAEligible: cta.domainCTAEligible,
    whyDomainCTABlocked: cta.whyDomainCTABlocked,
    domainClaimSource: "verified_context_only",
    universalStage,
    domainStage,
    fineTuningBlock,
  };
}
