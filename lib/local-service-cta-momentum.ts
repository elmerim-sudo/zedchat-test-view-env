/**
 * Extra gating for local / trades / roofing-style domains: first inspection-style CTA
 * should follow situation clarity, not a bare “what services” question.
 */

function norm(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Concrete situation / next-step interest in the user’s words (this turn). */
export function hasLocalServiceConcreteContextSignal(lastUserText: string): boolean {
  const t = norm(lastUserText);
  if (t.length < 3) return false;
  return (
    /\b(akuutti|vuot|vuoto|koste|katon ikä|katon kunn|katolle|katolla|omakot|mökki|rivitalo|kerrostalo|paritalo|remont|kattoremont|uusiminen|uusi katto|tarjouspy|tarjouksen|arvion|arvioinn|kuntotarkast|haluan (arvi|tarkast)|pyydän (arvi|tarjous)|ennaltaehkäis|suunniteltu urakka|urakkaan|ensi (kesänä|keväänä)|tänä vuonna|vedenkest|läpivuoto|myöhemmin (kun|kunhan))\b/i.test(
      t
    ) ||
    /\b(acute|leak|water damage|roof age|replacement|re-roof|inspection|estimate|quote|planned project|detached|townhouse|cabin)\b/i.test(
      t
    )
  );
}

function hasPainOrUrgencyCue(lastUserText: string): boolean {
  const t = norm(lastUserText);
  if (t.length > 220) return false;
  return /\b(akuutti|kiire|heti|vuot|vuoto|koste|kosteus|hätä|urgent|asap|leak|water damage|tarvitsen apua|quickly)\b/i.test(
    t
  );
}

function hasExplicitNextStepAsk(lastUserText: string): boolean {
  const t = norm(lastUserText);
  return /\b(tule katsomaan|käy katsomassa|tarkastus|arvio|arvion|päästä eteenpäin|next step|get a quote|request quote|varaa|book|schedule|ota yhteyttä|contact|sähköpost|email me|lähetä tarjous|tee varaus|varauksen)\b/i.test(
    t
  );
}

/**
 * True when a local-service CTA is “earned” beyond generic browsing.
 */
export function hasLocalServiceSalesMomentum(params: {
  lastUserText: string;
  microCommitmentAffirmed: boolean;
  certaintyTotal: number;
  discoveryEngaged: boolean;
  userTurnCount: number;
}): boolean {
  if (hasLocalServiceConcreteContextSignal(params.lastUserText)) return true;
  if (hasPainOrUrgencyCue(params.lastUserText)) return true;
  if (hasExplicitNextStepAsk(params.lastUserText)) return true;
  if (params.microCommitmentAffirmed && params.certaintyTotal >= 6) return true;
  if (params.discoveryEngaged && params.userTurnCount >= 4 && params.certaintyTotal >= 5) {
    return true;
  }
  if (params.certaintyTotal >= 8) return true;
  return false;
}

export function isHomeLikeLocalServiceDomain(
  profile: "roofing" | "home_services" | "renovation" | string
): boolean {
  return profile === "roofing" || profile === "home_services" || profile === "renovation";
}
