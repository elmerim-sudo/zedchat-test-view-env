/**
 * Greeting / rapport detection for chat sales pacing.
 * Pure greetings must not trigger strict lead-question flow or demo close.
 */

function normalize(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when the user message is only a light hello / opener (no substance). */
export function isGreetingOnlyMessage(text: string): boolean {
  const t = normalize(text);
  if (t.length === 0 || t.length > 56) return false;
  return /^(moi|mo\b|moikka|moro|hei|heippa|heissan|terve|moihei|hello|hi|hey|howdy|good (morning|afternoon|evening)|morning|afternoon|evening|sup|yo)\b/i.test(
    t
  );
}

/** First one or two user turns (very early in thread). */
export function isVeryEarlyConversation(userTurnCount: number): boolean {
  return userTurnCount >= 1 && userTurnCount <= 2;
}

/** Standalone kyllä/joo/yes — not enough to unlock lead flow. */
export function isWeakAffirmativeOnly(text: string): boolean {
  const t = String(text || "").trim();
  if (t.length > 24) return false;
  return /^(kyllä|joo|juu|jep|yes|sure|yep|ok|okei|okei\.?|ok\.?)$/i.test(t);
}

/**
 * Short neutral “still here” signals after an assistant turn — not a new topic, not a close.
 * Wider than weak affirmative (selvä, got it, alright). Used for smart continue + CTA hold context.
 */
export function isNeutralAcknowledgmentOnly(text: string): boolean {
  const t = String(text || "").trim();
  if (t.length === 0 || t.length > 48) return false;
  if (
    /^(kyllä|joo|juu|jep|yes|sure|yep|ok|okei|okei\.?|ok\.?|selvä|selva|selkee|alright|all right|got it|gotcha|fine|np|no problem|hyvä|hyva)\s*$/i.test(
      t
    )
  ) {
    return true;
  }
  // Light continuance after a list / prior turn — still not substantive fit (cross-language).
  if (
    /^(ok|okei|joo|juu|kyllä|selvä|selva)\s*[,!.]?\s*(kiitos|thanks|thank you|thx|kiitti)\s*\.?!?$/i.test(
      t
    )
  ) {
    return true;
  }
  // Bare thanks — same pacing as "ok" (not new substance).
  return /^(kiitos|thanks|thank you|thx|kiitti)\s*\.?!?$/i.test(t);
}

/**
 * Explicit intent to proceed into demo / contact / quote — unlocks configured lead flow.
 * Does NOT include weak affirmatives or vague "tell me more" alone.
 */
export function userShowsExplicitLeadFlowInterest(text: string): boolean {
  if (isWeakAffirmativeOnly(text)) return false;
  const t = normalize(text);
  if (t.length < 4) return false;
  return /\b(haluan (demon|demoa|kokeilla|varata|tarjouksen|yhteydenoton)|haluaisin (demon|kokeilla|varata)|kiinnostaa kokeilla|ota yhteyttä|yhteystiedot|sähköpostiini|lähetä (tarjous|demo)|book(ing)? (a )?demo|schedule (a )?(call|demo)|pyydän tarjouksen|varaa (demo|aika|käynti)|mennään(kö)? demon|sign me up|contact me|get in touch|request (a )?quote)\b/i.test(
    t
  );
}

/** Meta-friction: confused, annoyed, or asking why the bot behaved oddly — must not continue locked lead script. */
export function userExpressesConfusionOrMetaComplaint(text: string): boolean {
  if (userExpressesFactualCorrection(text)) return false;
  const t = normalize(text);
  if (t.length < 3) return false;
  return (
    /^(häh|hä|what|huh)\b/i.test(t) ||
    /\b(mitä tarkoitat|mitä tarkotat|mitä tarkotit|what do you mean|what exactly do you mean|miksi sanoit|miksi sanoit noin|why did you say|why say that|ai missä|ai mihin|which place do you mean|where do you mean)\b/i.test(
      t
    ) ||
    /\b(miksi et|miks et|mikset|why (didn|won)|why don't|why not|en ymmärt|en ymmarra|don't understand|do not understand|miksi sä|miksi sinä|mikset sä|mitä sä|mitä sinä|mitä helv|what are you|mikä tämä on|mikä hitto|selitä|explain yourself|robotti|robot|skripti|script)\b/i.test(
      t
    ) ||
    /\b(moikannut|moikkaa|greet|say hi|sano hei)\b/i.test(t)
  );
}

/**
 * User disputes a factual claim (must acknowledge and correct — not treated as a lead-question answer).
 */
export function userExpressesFactualCorrection(text: string): boolean {
  const t = normalize(text);
  if (t.length < 3 || t.length > 220) return false;
  return (
    /\b(ei oo totta|ei pidä paikkaansa|ei pidä\s+paikkaansa|väärin|ei ole totta|not true|that'?s wrong|that is wrong|incorrect|you'?re wrong|you are wrong|väärä(t)?\s+tiedot|wrong info|korjaan|actually|itse asiassa|ei pitänyt paikkaansa|se ei ole niin)\b/i.test(
      t
    ) ||
    /\b(se toimii (vain|vaan)|works only|only works)\b/i.test(t) ||
    /^ei( ole| oo)? oike(in|a)\b/i.test(t)
  );
}

/** Meaningful interest short of explicit demo/contact — can unlock configured lead flow with context. */
export function userShowsMeaningfulLeadInterest(text: string): boolean {
  if (isGreetingOnlyMessage(text)) return false;
  if (isNoiseOnlyMessage(text)) return false;
  const t = normalize(text);
  if (t.length < 4) return false;
  return /\b(kerro lisää|lisää tietoa|tell me more|more info|kiinnostaa|kiinnostaisi|mielenkiintoista|interesting|miten tämä voisi auttaa|how could this help|vois olla hyödyllinen|could be useful|kuulostaa hyvältä|sounds (good|useful)|haluan kuulla|want to hear|näytä|show me|voisitko selittää|can you explain|miten tää auttaa|how does this help)\b/i.test(
    t
  );
}

export function isNoiseOnlyMessage(text: string): boolean {
  const t = normalize(text);
  if (t.length === 0 || t.length > 32) return false;
  if (t.length <= 2) {
    if (isGreetingOnlyMessage(t) || isWeakAffirmativeOnly(t) || isNeutralAcknowledgmentOnly(t)) {
      return false;
    }
    return /^[\p{L}\p{N}]{1,2}$/u.test(t);
  }
  return /^(test|testing|asd|asdf|xxx|foo|bar|123|kokeilu|lol|haha|heihei)$/i.test(t.trim());
}
