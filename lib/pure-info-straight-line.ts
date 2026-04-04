/**
 * Small helpers for pure_info straight-line selling.
 * Goal:
 * - Answer "what do you offer / what do you do / what's included" cleanly
 * - Keep the bot in consultative forward motion
 * - Avoid weak passive closers before lead / CTA stage
 * - Work across industries, not just home services
 */

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((re) => re.test(text));
}

function cleanContextChunk(text: string): string {
  return String(text || "")
    .replace(/^[-*•\d.)]+\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitContextLines(context: string): string[] {
  const raw = String(context || "");
  const baseLines = raw
    .split(/\r?\n/)
    .map(cleanContextChunk)
    .filter(Boolean);

  const chunks: string[] = [];

  for (const line of baseLines) {
    chunks.push(line);

    if (line.length > 80) {
      const sentenceParts = line
        .split(/(?<=[.!?])\s+|(?<=[:;])\s+/)
        .map(cleanContextChunk)
        .filter((part) => part.length >= 6 && part !== line);
      chunks.push(...sentenceParts);
    }

    if (/:/.test(line)) {
      const [, tail] = line.split(/:(.+)/, 2);
      if (tail) {
        const listParts = tail
          .split(/\s*\|\s*|,\s+|\/|\s+(?:ja|sekä|and|including)\s+/i)
          .map(cleanContextChunk)
          .filter((part) => part.length >= 4);
        chunks.push(...listParts);
      }
    }
  }

  return [...new Map(chunks.map((chunk) => [norm(chunk), chunk])).values()];
}

const SERVICES_INTENT_PATTERNS_RAW: RegExp[] = [
  /\bmitä palveluita\b/i,
  /\bmitä palveluja\b/i,
  /\bmitä palvelu(?:a|ja|ita)?\b/i,
  /\bmitä te tarjo(?:atte)?\b/i,
  /\bmitä teette\b/i,
  /\bmitä te teette\b/i,
  /\bmitä kaikkea te(?:ette| tarjoatte)?\b/i,
  /\bmitä muuta te(?:ette| tarjoatte)?\b/i,
  /\btarjoatteko\b/i,
  /\bteettekö myös\b/i,
  /\bonko teillä\b/i,
  /\bmitä tämä sisält(?:ää)?\b/i,
  /\bmitä tähän sisältyy\b/i,
  /\bmitä sisältyy\b/i,
  /\bmillaista palvelua\b/i,
  /\bwhat services\b/i,
  /\bwhat do you (?:offer|do|provide)\b/i,
  /\bwhat else do you (?:offer|do|provide)\b/i,
  /\bdo you also\b/i,
  /\bdo you provide\b/i,
  /\bdo you offer\b/i,
  /\bwhat(?:'s| is) included\b/i,
  /\bwhat does this include\b/i,
  /\bwhat is included\b/i,
  /\bour services\b/i,
  /\bservices\b/i,
];

const NON_SERVICES_DOMINANT_PATTERNS: RegExp[] = [
  /\bhinta\b/i,
  /\bhinnoittelu\b/i,
  /\bpaljonko\b/i,
  /\bmaksaa\b/i,
  /\bprice\b/i,
  /\bpricing\b/i,
  /\bcost\b/i,
  /\bquote\b/i,
  /\btoimitus\b/i,
  /\bshipping\b/i,
  /\bdelivery\b/i,
  /\bpalautus\b/i,
  /\breturn\b/i,
  /\btakuu\b/i,
  /\bwarranty\b/i,
  /\bkoko\b/i,
  /\bsize\b/i,
  /\bväri\b/i,
  /\bcolor\b/i,
  /\bmaterial\b/i,
  /\bmateriaali\b/i,
  /\bavailability\b/i,
  /\bvarastossa\b/i,
  /\baikataulu\b/i,
  /\btimeline\b/i,
];

const SERVICES_OVERRIDE_WORDS: RegExp[] = [
  /\bpalvelu\b/i,
  /\bpalvelut\b/i,
  /\bteette\b/i,
  /\bte teette\b/i,
  /\btarjoatte\b/i,
  /\bwhat do you\b/i,
  /\bwhat services\b/i,
  /\bincluded\b/i,
  /\binclude\b/i,
];

/** User asks what you offer / do / services — generalized across industries. */
export function detectServicesQuestion(lastUserText: string): boolean {
  const raw = String(lastUserText || "").trim();
  const t = norm(raw);

  if (t.length < 4) return false;

  const hasServiceIntent = hasAny(raw, SERVICES_INTENT_PATTERNS_RAW) || hasAny(t, SERVICES_INTENT_PATTERNS_RAW);
  if (!hasServiceIntent) return false;

  const hasDominantNonServiceSignal = hasAny(t, NON_SERVICES_DOMINANT_PATTERNS);
  const hasServiceOverride = hasAny(t, SERVICES_OVERRIDE_WORDS) || hasAny(raw, SERVICES_OVERRIDE_WORDS);

  if (hasDominantNonServiceSignal && !hasServiceOverride) return false;

  return true;
}

export function detectPricingSoftThread(lastUserText: string): boolean {
  const t = norm(lastUserText);
  return /\b(hinta|hinnoittelu|hinnan|paljonko|maksaa|maksoi|pricing|price|cost|quote|budget)\b/i.test(
    t
  );
}

/**
 * Extract short, concrete service hints from KB / context.
 * Prefers action/service lines over fluffy brand lines.
 */
export function extractContextServiceHints(context: string, maxLines: number): string {
  const lines = splitContextLines(context);

  const concreteServiceRe =
    /\b(asennus|asennamme|korjaus|korjaukset|huolto|huollot|remontti|remontit|suunnittelu|konsultointi|kartoitus|arvio|tarkastus|ylläpito|käyttöönotto|integraatio|automaatio|tuki|ylläpito|auditointi|analyysi|raportointi|koulutus|valmennus|workshop|paketti|palvelu|palvelut|ratkaisu|ratkaisut|subscription|plan|service|services|repair|repairs|maintenance|install|installation|setup|consulting|implementation|integration|automation|support|audit|analysis|training|coaching|strategy|package|packages|inspection|assessment|design|development)\b/i;

  const fluffRe =
    /\b(laadukas|kestävä|luotettava|ammattitaitoinen|paras|moderni|premium|erinomainen|high[- ]quality|trusted|reliable|professional|best[- ]in[- ]class|top[- ]tier)\b/i;

  const filtered = lines
    .filter((l) => l.length >= 6 && l.length <= 140)
    .map((l) => l.replace(/\s+/g, " ").trim());

  const scored = filtered.map((line) => {
    let score = 0;
    const matches = line.match(new RegExp(concreteServiceRe.source, "gi")) || [];
    if (matches.length > 0) score += Math.min(5, matches.length + 1);
    if (/[,:/]|(?:\s-\s)/.test(line)) score += 1;
    if (/\b(and|sekä|myös|including|esimerkiksi|for example)\b/i.test(line)) score += 1;
    if (matches.length >= 2) score += 2;
    if (fluffRe.test(line) && !concreteServiceRe.test(line)) score -= 2;
    return { line, score };
  });

  const uniq = [...new Map(scored.map((x) => [norm(x.line), x])).values()]
    .sort((a, b) => b.score - a.score)
    .filter((x) => x.score > 0)
    .map((x) => x.line);

  if (uniq.length === 0) {
    return "(none — infer honestly from VERIFIED_CONTEXT prose)";
  }

  return uniq.slice(0, Math.max(1, maxLines)).join(" | ");
}

const PASSIVE_FI =
  /\b(jos sinulla on (muita )?kysymyksiä|jos haluat lisätiet(?:oa)?|ota yhteyttä jos|kerro (vain )?jos|olen täällä (auttamassa|apuna)|onko (jotain )?muuta.{0,40}(mistä haluaisit|voisin auttaa)|kysy (vapaasti )?jos|tarvitsetko apua myöhemmin|jos tarvitset apua myöhemmin|voinko auttaa muulla tavalla|jos tämä kuulostaa hyödylliseltä|haluatko tietää lisää|haluaisitko tietää lisää|palaa asiaan|voimme palata tähän myöhemmin|kerro jos voin auttaa|voit palata tähän myöhemmin|autan mielelläni myöhemmin)\b/i;

const PASSIVE_EN =
  /\b(if you have (any )?other questions|if you want (more )?info|let me know if|i'?m here (to help|if you need)|anything else you('d)? like to (discuss|talk about)|feel free to (reach out|ask)|contact us if|happy to help (if|when)|can i help (you )?(in )?any other way|if this sounds (useful|good|helpful)|would you like to know more|want to hear more|come back (to this|later)|we can (revisit|come back to this)|tell me if you want more|if you need help later)\b/i;

/**
 * Before lead / CTA stage we want forward motion, not passive support sign-offs.
 */
export function hasForbiddenPassivePreLeadClosing(text: string, replyLang: "fi" | "en"): boolean {
  const s = String(text || "");
  if (replyLang === "fi") return PASSIVE_FI.test(s);
  return PASSIVE_EN.test(s);
}

/**
 * Heuristic:
 * reply sounds like generic marketing fluff instead of clearly naming
 * what the company actually does / offers.
 */
export function draftLooksLikeVagueQualityServiceAnswer(reply: string): boolean {
  const s = String(reply || "").trim();
  if (s.length < 24) return false;

  const qualityOnly =
    /\b(laadukk|kestäv|luotettav|ammattitaito|moderni|premium|asiantuntev|high[- ]quality|durable|reliable|professional|premium|trusted|expert)\b/i.test(
      s
    );

  const genericBenefitOnly =
    /\b(ratkaisu|ratkaisut|helpotamme|parannamme|tehostamme|optimoimme|kokonaisvaltainen|tailored|custom|efficient|streamlined|end[- ]to[- ]end)\b/i.test(
      s
    );

  const concreteWork =
    /\b(korjaus|huolto|asennus|remontti|uusiminen|tarkastus|arvio|kartoitus|suunnittelu|konsultointi|integraatio|auditointi|analyysi|raportointi|koulutus|valmennus|ylläpito|tuki|käyttöönotto|kehitys|design|development|implementation|integration|repair|maintenance|installation|inspection|assessment|consulting|training|support|setup|audit|analysis|reporting|strategy|subscription|plan|package|service|services)\b/i.test(
      s
    );

  const listStructure =
    /[:,/]|(?:\b(esimerkiksi|such as|including|for example|kuten)\b)/i.test(s);

  return ((qualityOnly || genericBenefitOnly) && !concreteWork) || (!concreteWork && !listStructure && s.length > 42);
}
