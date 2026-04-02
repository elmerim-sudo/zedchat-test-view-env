import type { LoadedChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import { mergeSalesMemory, type SalesMemory } from "@/lib/extract-sales-memory";

export type LeadQuestion = {
  id: string;
  label: string;
  enabled: boolean;
};

function normalizeText(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s@?.!:/+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimOneLine(text: string, max = 500): string {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function extractEmailLoose(text: string): string | undefined {
  const m = String(text || "").match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return m?.[0];
}

function isShortAckMessage(text: string): boolean {
  const n = normalizeText(text);
  return /^(ok|okei|oke|joo|juu|jees|jes|kyllä|kylla|yes|yep|yeah|sure|selvä|selva|ok thanks|kiitos|thanks)[.!]*$/.test(
    n
  );
}

function isSoftDeferralMessage(text: string): boolean {
  const n = normalizeText(text);
  return (
    /\b(ei vielä|ei viela|ei nyt|ehkä myöhemmin|ehka myohemmin|myöhemmin|myohemmin|not yet|maybe later|later|not now|another time)\b/.test(
      n
    ) ||
    /^(ei|no)[.!]*$/.test(n)
  );
}

function isHardDeclineMessage(text: string): boolean {
  const n = normalizeText(text);
  return /\b(ei kiinnosta|en halua|ei tarvetta|not interested|don't want|do not want|no thanks|ei kiitos)\b/.test(
    n
  );
}

function isGreetingLikeMessage(text: string): boolean {
  const n = normalizeText(text);
  return /^(moi|moikka|hei|hello|hi|terve|heippa)[.!]*$/.test(n);
}

function isClearlyGeneralQuestion(text: string): boolean {
  const t = String(text || "").trim();
  const n = normalizeText(t);
  if (/[?？]\s*$/.test(t)) return true;
  return /^(mitä|mika|mikä|miten|milloin|missä|missa|miksi|paljonko|voitteko|voisitteko|how|what|when|where|why|which|can you|could you|do you|does|is|are|will)\b/.test(
    n
  );
}

function isBinaryLeadQuestionLabel(label: string): boolean {
  const n = normalizeText(label);
  return /^(haluaisitko|kiinnostaako|onko|sopisiko|voisiko|can|could|would|are you|is this|do you want|would you like)\b/.test(
    n
  );
}

function shouldTreatMessageAsLeadAnswer(params: {
  message: string;
  currentQuestionLabel?: string;
}): boolean {
  const { message, currentQuestionLabel } = params;
  const t = String(message || "").trim();
  if (!t) return false;
  if (isEmailOnlyMessage(t)) return false;
  if (isGreetingLikeMessage(t)) return false;
  if (isHardDeclineMessage(t)) return false;
  if (isSoftDeferralMessage(t)) return false;
  if (isClearlyGeneralQuestion(t)) return false;

  if (isShortAckMessage(t)) {
    return isBinaryLeadQuestionLabel(String(currentQuestionLabel || ""));
  }

  return true;
}

function naturalQuestionHint(label: string, replyLang: "fi" | "en"): string {
  const cleaned = trimOneLine(label, 500).replace(/[?!.]+$/g, "");
  if (!cleaned) {
    return replyLang === "fi"
      ? "Kysy seuraava lead-kysymys luonnollisella suomella."
      : "Ask the next lead question in natural language.";
  }

  return replyLang === "fi"
    ? `Muotoile tämä kysymys luonnolliseksi, lyhyeksi suomeksi säilyttäen täysin sama tarkoitus: "${cleaned}".`
    : `Rewrite this question into short, natural language while keeping exactly the same meaning: "${cleaned}".`;
}

export function normalizeLeadQuestionsPayload(raw: unknown): LeadQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 3)
    .map((item, i) => {
      const o = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      return {
        id: String(o.id || `q${i + 1}`).replace(/[^\w-]/g, "").slice(0, 48) || `q${i + 1}`,
        label: trimOneLine(String(o.label ?? ""), 500),
        enabled: o.enabled === false ? false : true,
      };
    })
    .filter((q) => q.label.length > 0);
}

/** Enabled questions with non-empty labels, max 3. */
export function getActiveLeadQuestions(config: LoadedChatbotSalesConfig): LeadQuestion[] {
  if (!config.leadQuestionsEnabled) return [];
  return (config.leadQuestions || []).filter((q) => q.enabled && q.label.trim()).slice(0, 3);
}

export function leadQuestionEmailGateActive(
  config: LoadedChatbotSalesConfig,
  activeQs: LeadQuestion[]
): boolean {
  return (
    Boolean(config.enabled) &&
    config.mode === "lead" &&
    Boolean(config.leadQuestionsEnabled) &&
    activeQs.length > 0
  );
}

/** True when all active questions have a stored answer. */
export function isLeadQuestionFlowComplete(
  activeQs: LeadQuestion[],
  answers: Record<string, string> | undefined
): boolean {
  if (!activeQs.length) return true;
  const a = answers || {};
  return activeQs.every((q) => String(a[q.id] || "").trim().length > 0);
}

/** User message is basically only an email (trying to skip questions). */
export function isEmailOnlyMessage(text: string): boolean {
  const t = String(text || "").trim();
  const em = extractEmailLoose(t);
  if (!em) return false;
  const rest = t.replace(em, "").replace(/[\s.,;:!?-]+/g, "").trim();
  return rest.length < 3;
}

/**
 * Append user's answer for the question we were waiting on.
 * Only store the message if it genuinely looks like an answer to the current lead step.
 */
export function applyLeadQuestionUserAnswer(params: {
  memory: SalesMemory;
  lastUserText: string;
  activeQs: LeadQuestion[];
}): SalesMemory {
  const { memory, lastUserText, activeQs } = params;
  if (!activeQs.length || !memory.currentLeadQuestionId) return memory;

  const currentQuestion = activeQs.find((q) => q.id === memory.currentLeadQuestionId);
  if (
    !shouldTreatMessageAsLeadAnswer({
      message: lastUserText,
      currentQuestionLabel: currentQuestion?.label,
    })
  ) {
    return memory;
  }

  const tid = memory.currentLeadQuestionId;
  const trimmed = trimOneLine(lastUserText, 1200);
  const answers = { ...(memory.leadQuestionAnswers || {}), [tid]: trimmed };
  const completed = isLeadQuestionFlowComplete(activeQs, answers);
  const asked = Array.from(new Set([...(memory.leadQuestionsAsked || []), tid])).slice(0, 8);

  return mergeSalesMemory(memory, {
    leadQuestionAnswers: answers,
    currentLeadQuestionId: undefined,
    leadQuestionFlowCompleted: completed,
    leadQuestionsAsked: asked,
  });
}

/**
 * If the user wrote a long, clearly contextual message before we asked the first configured
 * question, treat it as the answer to the first pending question.
 * This stays conservative on purpose to avoid hijacking normal questions into lead answers.
 */
export function maybePrefillLongMessageAsFirstLeadAnswer(params: {
  memory: SalesMemory;
  lastUserText: string;
  activeQs: LeadQuestion[];
}): SalesMemory {
  const { memory, lastUserText, activeQs } = params;
  if (!activeQs.length) return memory;
  if (memory.currentLeadQuestionId) return memory;
  if (isEmailOnlyMessage(lastUserText)) return memory;
  if (isGreetingLikeMessage(lastUserText)) return memory;
  if (isClearlyGeneralQuestion(lastUserText)) return memory;
  if (isSoftDeferralMessage(lastUserText) || isHardDeclineMessage(lastUserText)) return memory;

  const first = activeQs.find((q) => !String(memory.leadQuestionAnswers?.[q.id] || "").trim());
  if (!first) return memory;

  const t = trimOneLine(lastUserText, 1200);
  if (t.length < 140) return memory;
  const wordCount = t.split(/\s+/).filter(Boolean).length;
  if (wordCount < 18) return memory;

  const answers = { ...(memory.leadQuestionAnswers || {}), [first.id]: t };
  const completed = isLeadQuestionFlowComplete(activeQs, answers);

  return mergeSalesMemory(memory, {
    leadQuestionAnswers: answers,
    leadQuestionFlowCompleted: completed,
    leadQuestionsAsked: Array.from(new Set([...(memory.leadQuestionsAsked || []), first.id])).slice(
      0,
      8
    ),
  });
}

/** Next configured question in dashboard order (first without an answer). */
export function getNextConfiguredLeadQuestion(
  activeQs: LeadQuestion[],
  memory: SalesMemory
): LeadQuestion | undefined {
  return activeQs.find((q) => !String(memory.leadQuestionAnswers?.[q.id] || "").trim());
}

const EMAIL_ASK_FI: string[] = [
  "Mikä sähköpostiosoite sinulla on?",
  "Mikä sähköposti olisi paras tähän?",
  "Jätä sähköpostiosoite tähän, niin välitän pyynnön eteenpäin.",
  "Mikä sähköposti sinulla on, niin saadaan tämä eteenpäin?",
  "Laita sähköpostiosoite tähän, niin tämä etenee.",
];

const EMAIL_ASK_EN: string[] = [
  "What’s the best email for this?",
  "What email should I use?",
  "Drop your email here and I’ll pass this along.",
  "What email works best for you here?",
  "Share your email and I’ll move this forward.",
];

/** Locked sentence when all configured questions are answered and email is needed. */
export function getLockedEmailRequestSentence(
  replyLang: "fi" | "en",
  variantSeed = 0
): string {
  const pool = replyLang === "fi" ? EMAIL_ASK_FI : EMAIL_ASK_EN;
  const idx = Math.abs(Math.floor(variantSeed)) % pool.length;
  return pool[idx] ?? pool[0];
}

/** When email ask is deferred (e.g. certainty), replace verbatim email block with micro-commitment instructions. */
export function formatMicroCommitmentEmailDeferBlock(params: {
  replyLang: "fi" | "en";
  leadMagnet?: string | null;
}): string {
  const lm = String(params.leadMagnet || "").trim() || "(lead magnet)";
  return `EMAIL_CAPTURE_DEFERRED: yes
MICRO_COMMITMENT_MODE: yes
- Do not ask for email this turn.
- Use max 2 short sentences.
- Sentence 1: grounded tie to the user's thread.
- Sentence 2: one small forward question, not contact capture.
- Lead magnet for context only: ${lm}
`;
}

/** Heuristic: user is asking something other than answering the configured lead question. */
export function userMessageLooksLikeGenuineQuestionOrObjection(text: string): boolean {
  const t = String(text || "").trim();
  if (t.length < 8) return false;
  if (isSoftDeferralMessage(t) || isHardDeclineMessage(t)) return true;
  if (/[?？]\s*$/.test(t)) return true;
  if (
    /^(how|what|why|when|where|who|which|can you|could you|do you|does|is |are |will |miksi|miten|missä|missa|milloin|kuka|paljonko|hinta|price|cost|voitteko|voisitteko|selitä|explain)\b/i.test(
      t
    )
  ) {
    return true;
  }
  if (
    /\b(but|however|concern|worried|expensive|too much|ei käy|ei sovi|ei kiinnosta|en ymmärrä|en vielä|not now|not yet)\b/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Prompt block for lead question sequencing.
 * Important: do NOT force exact verbatim output, because dashboard labels can be awkward.
 * The model must preserve meaning but phrase the question naturally in the visitor's language.
 */
export function formatLeadQuestionsPromptBlock(params: {
  activeQs: LeadQuestion[];
  memory: SalesMemory;
  lastUserText: string;
  replyLang: "fi" | "en";
}): string {
  const { activeQs, memory, lastUserText, replyLang } = params;
  if (!activeQs.length) return "";

  if (memory.leadQuestionFlowCompleted) {
    const emailLocked = JSON.stringify(getLockedEmailRequestSentence(replyLang));
    return `LEAD_QUESTIONS_STATUS: complete
NEXT_STEP: email_capture
EMAIL_REQUEST_TEXT: ${emailLocked}
EMAIL_CAPTURE_RULES:
- Ask for email now.
- One short sentence is allowed.
- Use natural wording.
- Keep the same meaning as EMAIL_REQUEST_TEXT.
- No extra pitch.
- No extra discovery.
- No soft filler like "if this sounds good" or "can I help with anything else".`;
  }

  const next = getNextConfiguredLeadQuestion(activeQs, memory);
  if (!next) {
    return `LEAD_QUESTIONS_STATUS: complete
LEAD_QUESTIONS_RULE: Ask for the visitor's email address next using short natural wording.`;
  }

  const interrupt = userMessageLooksLikeGenuineQuestionOrObjection(lastUserText);
  const naturalHint = naturalQuestionHint(next.label, replyLang);

  return `LEAD_QUESTIONS_STATUS: active
CONFIGURED_QUESTION_ORDER: ${activeQs.map((q) => q.id).join(" → ")}
NEXT_QUESTION_ID: ${next.id}
NEXT_QUESTION_RAW: ${JSON.stringify(next.label)}
ASK_ONLY_ONE_LEAD_QUESTION: yes
NATURALIZE_REQUIRED: yes
NATURALIZE_HINT: ${naturalHint}

STRICT_FLOW:
- Ask only the next pending lead question.
- Keep the same intent as NEXT_QUESTION_RAW.
- Do NOT repeat the previous lead question if the user already answered it.
- Do NOT advance to the next lead question if the user clearly declined, deferred, or objected.
- Do NOT ask for email until all configured questions are completed.
- Keep wording short, natural, and situation-appropriate.
- Avoid robotic intros like "Selvä, kiitos." before every question.

USER_MESSAGE_INTERRUPTION: ${interrupt ? "likely" : "no"}
${
  interrupt
    ? `INTERRUPTION_RULE:
- If the user asked a real side question or raised an objection, answer that briefly first in sentence 1.
- Then ask the naturalized version of NEXT_QUESTION_RAW in sentence 2.
- Keep both sentences short.
- Do not skip the thread they raised.`
    : `NO_INTERRUPTION_RULE:
- You may use a very short acknowledgment, but keep it natural.
- Then ask the next lead question in natural language.`
}
`;
}

export function buildLeadAnswersJsonForStorage(params: {
  activeQs: LeadQuestion[];
  answers: Record<string, string> | undefined;
}): string | null {
  const { activeQs, answers } = params;
  if (!activeQs.length || !answers) return null;

  const out: Record<string, { question: string; answer: string }> = {};
  for (const q of activeQs) {
    const a = trimOneLine(String(answers[q.id] || ""), 1200);
    if (!a) continue;
    out[q.id] = { question: q.label, answer: a };
  }

  if (Object.keys(out).length === 0) return null;
  return JSON.stringify(out);
}