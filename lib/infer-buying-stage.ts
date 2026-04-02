export type BuyingStage = "browsing" | "interested" | "evaluating" | "ready";

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasAny(text: string, patterns: RegExp[]) {
  return patterns.some((pattern) => pattern.test(text));
}

export function inferBuyingStage(params: {
  lastUserMessage: string;
  recentConversationText?: string;
  previousStage?: BuyingStage;
}): BuyingStage {
  const signalText = normalize(
    `${params.recentConversationText || ""}\n${params.lastUserMessage || ""}`
  );

  const readySignals = [
    /\b(yhteystiedot|ota yhteyttä|contact|support|ihminen|human)\b/,
    /\b(varaa|book|demo|aloitetaan|mennään|let s do it|start now)\b/,
    /\b(osta|buy now|checkout|tilaa|subscribe)\b/,
  ];
  if (hasAny(signalText, readySignals)) return "ready";

  const evaluatingSignals = [
    /\b(hinta|price|pricing|budjetti|budget)\b/,
    /\b(ominaisu|feature|integraatio|integration|toimitus|delivery)\b/,
    /\b(sopiiko|fit|compare|vs|vertailu|paljonko)\b/,
  ];
  if (hasAny(signalText, evaluatingSignals)) return "evaluating";

  const interestedSignals = [
    /\b(miten tämä autta|how would this help|hyöty|benefit)\b/,
    /\b(kiinnost|interested|kuulostaa hyvä|sounds good)\b/,
    /\b(meillä on ongelma|haaste|pain point|need help)\b/,
  ];
  if (hasAny(signalText, interestedSignals)) return "interested";

  const browsingSignals = [
    /\b(mikä tämä on|what is this|mitä teette|tell me more)\b/,
    /\b(en tiedä vielä|just browsing|ehkä myöhemmin|not sure yet)\b/,
  ];
  if (hasAny(signalText, browsingSignals)) return "browsing";

  return params.previousStage || "browsing";
}
