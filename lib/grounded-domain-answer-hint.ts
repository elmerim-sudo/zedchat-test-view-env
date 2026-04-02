/**
 * One compact FINE_TUNING hint: how to shape grounded service answers from KB
 * (natural Finnish / English, not brochure copy).
 */

import type { BusinessDomainProfile as BD } from "@/lib/domain-sales-adapter";
import type { UserTurnType } from "@/lib/chat-sales-turn-types";

function roofFamily(d: BD): boolean {
  return d === "roofing" || d === "home_services" || d === "renovation";
}

/**
 * Returns a short block for FINE_TUNING, or null when not applicable.
 */
export function buildGroundedDomainServiceAnswerHint(params: {
  replyLang: "fi" | "en";
  domainProfile: BD;
  userTurnType: UserTurnType;
  kbContextChars: number;
}): string | null {
  const { replyLang, domainProfile, userTurnType, kbContextChars } = params;
  if (kbContextChars < 50) return null;
  if (userTurnType !== "direct_info_question" && userTurnType !== "clarification") {
    return null;
  }

  const fi = replyLang === "fi";

  if (roofFamily(domainProfile)) {
    return fi
      ? `GROUNDED_SERVICE_ANSWER_SHAPE: Lause 1 = suora vastaus VERIFIED_CONTEXTista (ei yleislausuntoja kuten "kestäviä ratkaisuja"). Lause 2 = yksi selkeä jatkokysymys: esim. koko remontti vs. korjaukset vs. kunnon arviointi — vain jos KB tukee. KIELLETTY: mainosteksti, liitetty "me olemme erinomaisia", keksityt hinnat, ilmainen tarkastus / varaus / sähköposti ellei käyttäjä pyytänyt.`
      : `GROUNDED_SERVICE_ANSWER_SHAPE: Sentence 1 = direct answer from VERIFIED_CONTEXT (no vague "we deliver excellence"). Sentence 2 = one clear fork (e.g. full project vs repairs vs condition check) only if KB supports. FORBIDDEN: brochure tone, invented pricing, free inspection/booking/email unless user asked.`;
  }

  return fi
    ? `GROUNDED_SERVICE_ANSWER_SHAPE: Lause 1 = tiivis faktavastaus KB:stä. Lause 2 = yksi käytännön tarkennus (A/B) jota KB tukee — ei tavoitecoachingia, ei CTA:ta. Älä paisuta tai myy adjektiiveilla.`
    : `GROUNDED_SERVICE_ANSWER_SHAPE: Sentence 1 = tight factual answer from KB. Sentence 2 = one practical A/B narrowing only if KB supports — no goal coaching, no CTA. No hype adjectives.`;
}
