import { openai } from "@/lib/openAI";

type Params = {
  replyLang: "fi" | "en";
  lastUserText: string;
  previousAssistantText: string;
  questionLabel: string;
  isFirstConfiguredQuestion?: boolean;
};

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCompact(text: string): string {
  return normalize(text).replace(/\s+/g, "");
}

function looksLikeBinaryAffirmation(text: string): boolean {
  return /^(kyllä|kylla|joo|juu|jep|jees|ok|okei|yes|yep|yeah|sure|absolutely)\s*[!.]?$/i.test(String(text || "").trim());
}

function looksLikeBinaryRejection(text: string): boolean {
  return /^(ei|en|ei kiitos|en kiitos|no|nope|not now|maybe later)\s*[!.]?$/i.test(String(text || "").trim());
}

function userExpressesProblemState(text: string): boolean {
  const n = normalize(text);
  return /\b(huono\w*|vanha\w*|ongelm\w*|haaste\w*|ei toimi|rikki|hidas\w*|poor|old|outdated|problem\w*|issue\w*|not working|struggling)\b/i.test(
    n
  );
}

type SemanticUserKind =
  | "ack"
  | "problem"
  | "goal"
  | "preference"
  | "current_state"
  | "uncertainty"
  | "timing"
  | "topic_fragment"
  | "other_substantive";

const COMMON_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "have",
  "your",
  "you",
  "our",
  "are",
  "but",
  "about",
  "from",
  "what",
  "when",
  "where",
  "why",
  "how",
  "mitä",
  "mita",
  "mikä",
  "mika",
  "että",
  "joka",
  "jotka",
  "mutta",
  "kun",
  "niin",
  "tämä",
  "tama",
  "tuo",
  "toi",
  "sitä",
  "sita",
  "että",
  "on",
  "oli",
  "nyt",
  "me",
  "te",
  "ja",
  "jos",
]);

function pickReferenceToken(text: string): string | null {
  const tokens = normalize(text)
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 4 && !COMMON_STOPWORDS.has(t));
  if (tokens.length === 0) return null;
  tokens.sort((a, b) => b.length - a.length);
  return tokens[0] || null;
}

function classifySemanticUserKind(text: string): SemanticUserKind {
  const raw = String(text || "").trim();
  const n = normalize(raw);
  const words = n.split(/\s+/).filter(Boolean);
  const single = words.length === 1 ? words[0] || "" : "";
  if (!raw) return "ack";
  if (looksLikeBinaryAffirmation(raw) || looksLikeBinaryRejection(raw) || raw.length <= 8) return "ack";
  if (/[?？]/.test(raw) || /\b(not sure|maybe|perhaps|en tiedä|en oo varma|ehkä)\b/i.test(n)) return "uncertainty";
  if (/\b(today|tomorrow|next week|when|milloin|tänään|huomenna|ensi viik|ajankohta)\b/i.test(n) || /\b\d{1,2}([:.]\d{2})?\b/.test(n)) return "timing";
  if (userExpressesProblemState(raw)) return "problem";
  if (single && /(mpi|mpaa|mman|mmän|isempi|isempaa)$/.test(single)) return "preference";
  if (/\b(want|need|goal|looking to|haluan|haluaisin|tarvits|tavoite|pyrin)\b/i.test(n)) return "goal";
  if (/\b(prefer|would rather|toive|mieluiten|ominaisuus|feature)\b/i.test(n)) return "preference";
  if (/\b(i have|we have|currently|right now|mulla|meillä|nyt|on)\b/i.test(n)) return "current_state";
  if (words.length <= 3 && !/[?？]/.test(raw)) return "topic_fragment";
  return "other_substantive";
}

function isTooGenericBridge(bridge: string): boolean {
  return /^(mahtavaa|selvä|hyvä juttu|kuulostaa hyvältä|jep hyvä suunta|okei ymmärrän|great|got it|sounds good|good direction|okay i get you)\.?$/i.test(
    normalize(bridge)
  );
}

function buildContextAwareBridge(params: { replyLang: "fi" | "en"; lastUserText: string }): string {
  const userText = String(params.lastUserText || "").trim();
  const kind = classifySemanticUserKind(userText);
  const ref = pickReferenceToken(userText);
  if (!userText) return params.replyLang === "fi" ? "Selvä." : "Got it.";
  if (looksLikeBinaryAffirmation(userText)) return params.replyLang === "fi" ? "Mahtavaa." : "Great.";
  if (looksLikeBinaryRejection(userText)) return params.replyLang === "fi" ? "Ymmärrän." : "I understand.";
  if (kind === "problem") {
    return params.replyLang === "fi" ? "Ymmärrän, toi kuulostaa hankalalta." : "I get it, that sounds challenging.";
  }
  if (kind === "goal") return params.replyLang === "fi" ? "Hyvä tavoite." : "That makes sense.";
  if (kind === "preference") {
    return params.replyLang === "fi"
      ? "Hyvä nosto — toi voi tehdä ison eron lopputulokseen."
      : "Great point — that can make a big difference to the outcome.";
  }
  if (kind === "current_state") return params.replyLang === "fi" ? "Ymmärrän tilanteen." : "Got it, I understand your current situation.";
  if (kind === "uncertainty") return params.replyLang === "fi" ? "Hyvä että sanoit suoraan." : "Thanks for saying that clearly.";
  if (kind === "timing") return params.replyLang === "fi" ? "Selvä, hyvä että ajoitus tuli esiin." : "Got it, timing context helps.";
  if (kind === "topic_fragment") {
    if (ref) return params.replyLang === "fi" ? `Hyvä nosto: ${ref}.` : `Good point: ${ref}.`;
    return params.replyLang === "fi" ? "Hyvä nosto." : "Good point.";
  }
  if (ref) return params.replyLang === "fi" ? `Kiitos tarkennuksesta, keskitytään ${ref}-puoleen.` : `Thanks for clarifying, we'll focus on ${ref}.`;
  return params.replyLang === "fi" ? "Kiitos tarkennuksesta." : "Thanks for clarifying.";
}

function fallbackReply(replyLang: "fi" | "en", questionLabel: string): string {
  const label = String(questionLabel || "").trim();
  const bridge = buildContextAwareBridge({ replyLang, lastUserText: "" });
  if (!label) return bridge;
  return `${bridge} ${label}`;
}

function validateBridge(params: {
  bridgeSentence: string;
  questionLabel: string;
}): string | null {
  const questionLabel = String(params.questionLabel || "").trim();
  let bridge = String(params.bridgeSentence || "")
    .replace(/\s+/g, " ")
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "")
    .trim();

  if (!bridge) return null;
  if (/[?？]/.test(bridge)) return null;
  if (bridge.includes("\n")) return null;
  if (bridge.length > 90) return null;
  if (
    /\b(tarjoamme|autamme mielellämme|great question|happy to help|voinko auttaa muulla tavalla)\b/i.test(
      bridge
    )
  ) {
    return null;
  }

  const labelNorm = normalize(questionLabel);
  const bridgeNorm = normalize(bridge);
  const labelLoose = normalizeCompact(questionLabel);
  const bridgeLoose = normalizeCompact(bridge);

  if (
    (labelNorm && bridgeNorm.includes(labelNorm)) ||
    (labelLoose && bridgeLoose.includes(labelLoose))
  ) {
    return null;
  }

  const sentenceParts = bridge
    .split(/(?<=[.!。！？])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (sentenceParts.length > 1) return null;

  bridge = bridge.replace(/[.!。！？]+\s*$/g, "").trim();
  if (!bridge) return null;

  return `${bridge}.`;
}

export async function buildConfiguredLeadQuestionReply(params: Params): Promise<string> {
  const questionLabel = String(params.questionLabel || "").trim();
  const semanticKind = classifySemanticUserKind(params.lastUserText);
  const referenceToken = pickReferenceToken(params.lastUserText);
  const userIsSubstantive =
    semanticKind !== "ack" &&
    String(params.lastUserText || "").trim().length >= 6;
  const strictGenericGuardForQ1 = Boolean(params.isFirstConfiguredQuestion) && userIsSubstantive;
  const fallbackBridge = buildContextAwareBridge({
    replyLang: params.replyLang,
    lastUserText: params.lastUserText,
  });
  const fallback = questionLabel ? `${fallbackBridge} ${questionLabel}` : fallbackBridge;
  if (!questionLabel) return fallback;

  const systemPrompt =
    params.replyLang === "fi"
      ? `Kirjoita tasan yksi lyhyt, luonnollinen bridge-lause verkkosivuchatin myyntibotille.

Säännöt:
- Vastaa vain yhdellä lyhyellä lauseella.
- Reagoi käyttäjän viimeiseen viestiin luonnollisesti ja inhimillisesti.
- Ei kysymysmerkkiä.
- Ei uutta kysymystä.
- Ei outcome pushia.
- Ei yritysesitettä tai corporate-filleriä.
- Ei fraaseja kuten "Tarjoamme", "Autamme mielellämme", "Great question".
- Älä toista configured question labelia tai muotoile sitä uudelleen.
- Hyviä tyylejä: "Mahtavaa.", "Selvä.", "Hyvä juttu.", "Kuulostaa hyvältä.", "Jep, hyvä suunta.", "Okei, ymmärrän."
- Palauta vain bridge-lause, ei mitään muuta.`
      : `Write exactly one short, natural bridge sentence for a website sales chat.

Rules:
- Return exactly one short sentence.
- React naturally to the user's latest message.
- No question mark.
- No new question.
- No outcome push.
- No corporate filler.
- Do not repeat or rewrite the configured question label.
- Good styles: "Great.", "Got it.", "Sounds good.", "Good direction.", "Okay, I get you."
- Return only the bridge sentence.`;

  const userPrompt =
    params.replyLang === "fi"
      ? `Käyttäjän viimeisin viesti: ${params.lastUserText || "(tyhjä)"}
Edellinen assistant-viesti: ${params.previousAssistantText || "(tyhjä)"}
Seuraava configured question label exactina: ${questionLabel}`
      : `Latest user message: ${params.lastUserText || "(empty)"}
Previous assistant message: ${params.previousAssistantText || "(empty)"}
Next configured question label exactly: ${questionLabel}`;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.35,
      max_tokens: 30,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    });

    const raw = String(completion.choices[0]?.message?.content || "").trim();
    const bridge = validateBridge({
      bridgeSentence: raw,
      questionLabel,
    });
    if (!bridge) return fallback;
    const genericBridgeDetected = isTooGenericBridge(bridge);
    let finalBridge = bridge;
    let usedSemanticFallback = false;
    let usedRegeneratedBridge = false;

    if (genericBridgeDetected && strictGenericGuardForQ1) {
      try {
        const regenSystemPrompt =
          params.replyLang === "fi"
            ? `Kirjoita tasan yksi lyhyt, luonnollinen bridge-lause.
Säännöt:
- Reagoi suoraan käyttäjän viimeiseen viestiin (ei geneerinen kuittaus).
- Ei kysymysmerkkiä, ei toista kysymystä.
- Ei fraaseja kuten "Selvä.", "Hyvä juttu.", "Okei.", "Ymmärrän tilanteen.".
- Ei toista configured question labelia.
- Palauta vain yksi lause.`
            : `Write exactly one short, natural bridge sentence.
Rules:
- Respond directly to the user's latest message (not generic filler).
- No question mark and no extra question.
- Avoid generic fillers like "Got it.", "Sounds good.", "Okay.", "I understand the situation.".
- Do not repeat the configured question label.
- Return only one sentence.`;
        const regenUserPrompt =
          params.replyLang === "fi"
            ? `Käyttäjän viesti: ${params.lastUserText || "(tyhjä)"}
Configured question label: ${questionLabel}`
            : `User message: ${params.lastUserText || "(empty)"}
Configured question label: ${questionLabel}`;
        const regen = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          temperature: 0.25,
          max_tokens: 36,
          messages: [
            { role: "system", content: regenSystemPrompt },
            { role: "user", content: regenUserPrompt },
          ],
        });
        const regenRaw = String(regen.choices[0]?.message?.content || "").trim();
        const regenBridge = validateBridge({ bridgeSentence: regenRaw, questionLabel });
        if (regenBridge && !isTooGenericBridge(regenBridge)) {
          finalBridge = regenBridge;
          usedRegeneratedBridge = true;
        } else {
          finalBridge = buildContextAwareBridge({ replyLang: params.replyLang, lastUserText: params.lastUserText });
          usedSemanticFallback = true;
        }
      } catch {
        finalBridge = buildContextAwareBridge({ replyLang: params.replyLang, lastUserText: params.lastUserText });
        usedSemanticFallback = true;
      }
    }
    const finalReply = `${finalBridge} ${questionLabel}`;
    return finalReply;
  } catch {
    return fallback;
  }
}
