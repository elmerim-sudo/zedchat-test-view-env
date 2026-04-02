import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db/client";
import {
  conversation,
  knowledge_source,
  messages as messagesTable,
  metadata,
  teamMembers,
  user,
  chatBotMetadata,
  organizationBilling,
} from "@/db/schema";

import { countConversationTokens } from "@/lib/countConversationTokens";
import {
  ensureSalesOutcomeColumns,
  loadChatbotSalesConfig,
  type LoadedChatbotSalesConfig,
} from "@/lib/load-chatbot-sales-config";
import {
  loadChatbotOutcomeContext,
  type OutcomeContext,
} from "@/lib/load-chatbot-outcome-context";
import { openai, summarizeConversation } from "@/lib/openAI";
import { insertCtaEvent } from "@/lib/cta-events";
import { selectCtaVariant } from "@/lib/select-cta-variant";
import { resolveWidgetCtaUrl } from "@/lib/widget-cta-url";
import {
  extractSalesMemoryCandidate,
  mergeSalesMemory,
  parseSalesMemory,
  type SalesMemory,
} from "@/lib/extract-sales-memory";
import {
  ensureConversationSalesMemoryColumn,
  updateConversationSalesMemory,
} from "@/lib/conversation-sales-memory";
import { buildRagContext } from "@/lib/build-rag-context";
import {
  getOrganizationMonthlyMessageUsage,
  incrementOrganizationMessageUsage,
} from "@/lib/message-usage";
import { isOrganizationOverMessageLimit } from "@/lib/message-usage-gate";
import { checkRateLimit, getClientIpFromHeaders } from "@/lib/security/rate-limit";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";
import {
  buildLeadCompletionReply,
  leadDeliveryWarningMessage,
  leadDuplicateAssistantReply,
  leadDuplicateStatusLine,
  leadPersistFailedAssistantReply,
  leadSafeCaptureReply,
  leadSavedStatusLine,
} from "@/lib/lead-completion-reply";
import {
  collectInternalLeadEmails,
  filterPublicContactInfo,
  redactInternalEmailsFromText,
  replyContainsForbiddenInternalEmail,
} from "@/lib/lead-internal-email-guard";
import {
  persistChatLead,
  updateChatLeadEmailForConversation,
} from "@/lib/persist-chat-lead";
import {
  choosePostLeadPoliteClosingReply,
  detectLeadEmailCorrection,
  formatLeadEmailCorrectionFailedReply,
  formatLeadEmailCorrectionReply,
  isPostLeadPoliteDecline,
  isPostLeadSubstantiveNewTopic,
} from "@/lib/post-lead-polish";
import { resolveReplyLanguage } from "@/lib/reply-language";
import {
  buildLeadAnswersJsonForStorage,
  getActiveLeadQuestions,
  leadQuestionEmailGateActive,
  userMessageLooksLikeGenuineQuestionOrObjection,
} from "@/lib/lead-questions";
import {
  isGreetingOnlyMessage,
  isNeutralAcknowledgmentOnly,
  isNoiseOnlyMessage,
  isWeakAffirmativeOnly,
  userExpressesConfusionOrMetaComplaint,
  userExpressesFactualCorrection,
  userShowsExplicitLeadFlowInterest,
  userShowsMeaningfulLeadInterest,
} from "@/lib/greeting-detection";
import {
  explicitContactOrDemoRequest,
  isPureInfoIntent,
  type ChatTurnIntent,
} from "@/lib/reply-mode";
import { userDeclinedCurrentLeadStep } from "@/lib/lead-negative-detection";

/* ─────────────────────────────────────────────
   TYPES
   ───────────────────────────────────────────── */

type ProductType = "b2b_service" | "consumer_product" | "event" | "fitness" | "other";

type SalesProfile = {
  productName?: string;
  productType?: ProductType;
  targetAudience?: string;
  mainOutcome?: string;
  topBenefits?: string[];
  commonObjections?: string[];
  ctaType?: "buy_now" | "book" | "contact" | "request_quote" | "signup" | "visit";
  ctaUrl?: string;
};

type ChatResponse = {
  response: string;
  conversation_id?: string;
  chatbot_id?: string;
  lead_saved?: boolean;
  lead_duplicate?: boolean;
  lead_status_line?: string;
  reply_lang?: "fi" | "en";
  cta?: {
    label: string;
    url: string;
    type: "lead" | "product" | "booking";
    variant: "primary" | "secondary";
  };
  cta_debug?: {
    mode: string;
    enabled: boolean;
    turnIntent: string;
    ctaCreated: boolean;
    ctaUrl: string | null;
  };
};

type TurnIntent =
  | "contact"
  | "pricing"
  | "features"
  | "how_it_works"
  | "comparison"
  | "objection"
  | "buying_signal"
  | "generic_info"
  | "other";

type DiscoveryFocus =
  | "goal"
  | "current_flow"
  | "volume"
  | "pain_impact"
  | "decision_timeline"
  | "stakeholder"
  | "preferences"
  | "constraints"
  | "contact_or_demo";

type DiscoveryKnown = {
  goalKnown: boolean;
  currentFlowKnown: boolean;
  volumeKnown: boolean;
  painImpactKnown: boolean;
  timelineKnown: boolean;
  stakeholderKnown: boolean;
  preferencesKnown: boolean;
  constraintsKnown: boolean;
};

type ChatRequestBody = {
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  knowledge_source_ids: string[];
  organizationId: string | null;
};

type LeadQuestionLike = {
  id: string;
  label: string;
  enabled: boolean;
  required?: boolean;
};

type StructuredLeadAnswerType = "binary" | "timing" | "location" | "contact";

type ConfiguredLeadQuestionState = {
  nextQuestion: LeadQuestionLike | null;
  skippedAnswered: Array<{ id: string; label: string; answer: string }>;
};

type StructuredLeadPrefillCandidate = {
  answer: string;
  answerType: StructuredLeadAnswerType;
  sourceUserText: string;
  sourceAssistantText: string;
  reason: string;
};

type SmartOutcomeDecision = {
  allow: boolean;
  reason: string;
};

type TurnOrchestrationBranch =
  | "terminal_lead_capture"
  | "direct_answer_first"
  | "configured_flow"
  | "smart_outcome"
  | "discovery";

type RouteSalesMemory = SalesMemory & {
  buyingStage?: "new" | "curious" | "evaluating" | "ready" | "declined";
  discoveryEngaged?: boolean;
  microCommitmentAffirmed?: boolean;
  concreteFitDepth?: number;
  leadCaptured?: boolean;
  leadCaptureEmail?: string;
  leadQuestionFlowUnlocked?: boolean;
  leadQuestionFlowPaused?: boolean;
  leadQuestionFlowCompleted?: boolean;
  currentLeadQuestionId?: string;
  leadQuestionAnswers?: Record<string, string>;
  leadQuestionsAsked?: string[];
  outcomeAskedAtTurn?: number;
  outcomeAcceptedAtTurn?: number;
  outcomeDeclinedAtTurn?: number;
  awaitingLeadContactCapture?: boolean;
};

assertCriticalServerEnv();

/* ─────────────────────────────────────────────
   HELPERS
   ───────────────────────────────────────────── */

function stripMarkdownLinks(text: string): string {
  return String(text || "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}

function stripRawUrls(text: string): string {
  return String(text || "")
    .replace(/https?:\/\/[^\s)\]>'"]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function sanitizeAssistantReplyForCta(params: {
  reply: string;
  ctaType: "booking" | "product";
  replyLang: "fi" | "en";
}): string {
  void params.ctaType;
  void params.replyLang;
  let t = stripMarkdownLinks(params.reply);
  t = stripRawUrls(t);
  t = t.replace(/\s{2,}/g, " ").trim();
  return t;
}

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCompact(text: string): string {
  return normalize(text)
    .replace(/\s+/g, "")
    .replace(/([a-zåäö])\1+/gi, "$1");
}

function hardcodedFallback(replyLang: "fi" | "en", key: "no_reply" | "error") {
  if (replyLang === "fi") {
    return key === "no_reply"
      ? "Moi — kerro suoraan, mikä ois sulle ajankohtaisin juttu tässä just nyt?"
      : "Hups — joku meni hetkeksi solmuun. Kirjoita uudestaan, niin jatketaan heti.";
  }

  return key === "no_reply"
    ? "Hey — tell me straight up what would be most relevant for you right now?"
    : "Something glitched for a second. Send that again and we’ll keep going.";
}

function leadDeclinedFallbackReply(replyLang: "fi" | "en", sessionId: string): string {
  const fi = [
    "Ei mitään — mikä sua mietityttää tässä eniten just nyt?",
    "Selvä. Mikä ois se yksi juttu, jonka haluut selvittää ennen mitään päätöstä?",
    "Ymmärrän. Onko tässä enemmän ajoitus vai se, ettei vielä ole ihan varma fiilis?",
  ];
  const en = [
    "No problem — what’s the main thing you’re unsure about right now?",
    "All good. What’s the one thing you’d want to be clear on before making any move?",
    "Got it. Is this more about timing, or is the fit still unclear?",
  ];
  const pool = replyLang === "fi" ? fi : en;
  const seed = sessionId.split("").reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return pool[Math.abs(seed) % pool.length];
}

function normalizePlanValue(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeSubscriptionStatusValue(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function parseDateLike(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function isFutureDateLike(value: unknown, nowMs = Date.now()): boolean {
  const d = parseDateLike(value);
  return Boolean(d && d.getTime() > nowMs);
}

function hasWorkspaceChatAccess(params: {
  plan: unknown;
  subscription_status: unknown;
  cancel_at_period_end: unknown;
  current_period_end: unknown;
  trial_end: unknown;
}): boolean {
  const plan = normalizePlanValue(params.plan);
  const status = normalizeSubscriptionStatusValue(params.subscription_status);
  const supportedPlan = ["starter", "growth", "pro"].includes(plan);
  if (!supportedPlan) return false;

  const trialActive = isFutureDateLike(params.trial_end);
  const periodActive = isFutureDateLike(params.current_period_end);
  const cancelAtPeriodEnd = Boolean(params.cancel_at_period_end);

  if (status === "active" || status === "trialing") return true;
  if (!status && (trialActive || periodActive)) return true;
  if (status === "canceled" && cancelAtPeriodEnd && periodActive) return true;
  return false;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidPhone(value: string): boolean {
  const digits = String(value || "").replace(/[\s\-().+]/g, "");
  return /^\d{7,15}$/.test(digits);
}

function extractPhoneFromText(text: string): string | null {
  const match = String(text || "").match(/(\+?\d[\d\s().\-]{6,}\d)/);
  return match ? match[1].replace(/\s+/g, " ").trim() : null;
}

function extractContactInfo(text: string): { email?: string; phone?: string; url?: string } {
  const t = String(text || "");
  const email = (t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i) || [])[0];
  const url = (t.match(/https?:\/\/[^\s)]+/i) || [])[0];
  const phoneRaw = (t.match(/(\+?\d[\d\s().-]{7,}\d)/g) || [])[0];
  return {
    email,
    url,
    phone: phoneRaw ? phoneRaw.replace(/\s+/g, " ").trim() : undefined,
  };
}

function extractRecentUserMessages(allMessages: any[], maxCount = 6): string[] {
  return (Array.isArray(allMessages) ? allMessages : [])
    .filter((item) => item?.role === "user")
    .map((item) => String(item?.content || "").trim())
    .filter(Boolean)
    .slice(-maxCount);
}

function countSubstantiveUserTurns(messages: Array<{ role?: string; content?: unknown }>): number {
  return (Array.isArray(messages) ? messages : []).filter((m) => {
    if (m?.role !== "user") return false;
    const text = String(m?.content || "").trim();
    if (!text) return false;
    return (
      !isGreetingOnlyMessage(text) &&
      !isNoiseOnlyMessage(text) &&
      !isPureSocialWellbeingReply(text) &&
      !isWeakAffirmativeOnly(text) &&
      !isNeutralAcknowledgmentOnly(text)
    );
  }).length;
}

function previousAssistantAskedWellbeing(text: string): boolean {
  const n = normalize(text);
  if (!/[?？]/.test(String(text || ""))) return false;
  return /\b(miten menee|mitä kuuluu|kuinka menee|how are you|how'?s it going|how are things|what'?s up)\b/i.test(n);
}

function isPureSocialWellbeingReply(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (isNoiseOnlyMessage(raw) || isGreetingOnlyMessage(raw)) return true;

  const compact = normalizeCompact(raw);
  return [
    "hyvin",
    "hvin",
    "hyvn",
    "hyv",
    "ihanhyvin",
    "tosihyvin",
    "ok",
    "okei",
    "ihanokei",
    "allgood",
    "good",
    "prettygood",
    "fine",
    "great",
    "nice",
    "jees",
    "jep",
    "joo",
    "juu",
  ].includes(compact);
}

function isContactIntent(text: string): boolean {
  const n = normalize(text);
  return (
    /\b(yhteystiedot|yhteystieto|sähköposti|email|puhelin|numero|soita|ota yhteyttä|ota yhteys|asiakaspalvelu)\b/.test(n) ||
    /\b(contact|support|help|human|agent|representative)\b/.test(n) ||
    /\b(yhdistä|yhdista)\b.*\b(ihmiselle|asiakaspalvelijalle)\b/.test(n)
  );
}

function isPricingSignal(text: string): boolean {
  return /\b(hinta|hinnoittelu|maksaa|price|pricing|cost)\b/.test(normalize(text));
}

function isFeatureSignal(text: string): boolean {
  const n = normalize(text);
  return (
    /\b(ominaisu|feature|spec|tekninen|materiaal|material|koko|size|väri|color|malli|fit|istuvuus)\b/.test(n) ||
    /\b(toimitus|shipping|delivery|palautus|return|takuu|warranty)\b/.test(n)
  );
}

function isHowItWorksSignal(text: string): boolean {
  return /\b(miten se toimii|how does it work|how it works|käyttöönotto|setup|asennus|install)\b/.test(normalize(text));
}

function isComparisonSignal(text: string): boolean {
  return /\b(vs|vertaa|vertailu|compare|better than|parempi kuin|vaihtoehto)\b/.test(normalize(text));
}

function isObjectionSignal(text: string): boolean {
  const n = normalize(text);
  return (
    /\b(en tarvitse|ei tarvi|ei tarvitse|ei oo tärke|not important|no need)\b/.test(n) ||
    /\b(liian kallis|kallis|too expensive)\b/.test(n) ||
    /\b(en oo varma|en ole varma|not sure|maybe later|ei nyt|myöhemmin)\b/.test(n)
  );
}

function isBuyingSignal(text: string): boolean {
  return /\b(kyllä|kylla|joo|juu|ok|okei|sure|yes|sounds good|let s do it|let's do it)\b/.test(normalize(text));
}

function isDemoSignal(text: string): boolean {
  return /\b(demo|esittely|kokeilu|trial|book|call|soitto|varaa aika|book a call)\b/.test(normalize(text));
}

function isConcreteBusinessNeedSignal(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (/[?？]/.test(raw)) return false;
  if (
    isNoiseOnlyMessage(raw) ||
    isGreetingOnlyMessage(raw) ||
    isNeutralAcknowledgmentOnly(raw) ||
    isWeakAffirmativeOnly(raw)
  ) {
    return false;
  }
  if (userExpressesFactualCorrection(raw) || userExpressesConfusionOrMetaComplaint(raw)) return false;

  const n = normalize(raw);
  if (/^(en|ei|no|nope|nah|en oikeen tiiä|en oikein tiedä|not sure|idk)$/i.test(n)) return false;
  if (userDescribesProblemState(raw)) return true;
  if (hasTimingSignal(raw) || hasLocationSignal(raw)) return true;
  if (
    /\b(katto|roof|remontti|repair|replacement|asennus|installation|materiaal|material|väri|color|malli|style|koko|size|budjetti|budget|aikataulu|timeline|kiire|urgent|kestä|durab|pitkäikä|long lasting|huoleton|maintenance|quick|nope)\b/i.test(
      n
    )
  ) {
    return true;
  }

  const words = n.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && words.length <= 6 && words.some((w) => w.length >= 5)) return true;
  if (words.length === 1 && (words[0] || "").length >= 8) return true;
  return false;
}

function hasRealBusinessSignal(text: string, turnIntent: ChatTurnIntent): boolean {
  if (explicitContactOrDemoRequest(text)) return true;
  if (userShowsExplicitLeadFlowInterest(text) || userShowsMeaningfulLeadInterest(text)) return true;
  if (isConcreteBusinessNeedSignal(text)) return true;
  if (["contact", "pricing", "features", "how_it_works", "comparison", "buying_signal", "objection"].includes(turnIntent)) {
    return true;
  }
  return false;
}

function userDescribesProblemState(text: string): boolean {
  return /\b(ongelma|haaste|stressi|huoli|pelko|rikki|vaikea|liian kallis|hidas|ei toimi|problem|issue|pain|frustrat|broken|not working|expensive|slow|vanha|vuotaa|vaarassa)\b/.test(
    normalize(text)
  );
}

function replyUsesBadPainAcknowledgment(reply: string): boolean {
  return /^(hyvä|mahtavaa|loistavaa|great|awesome|amazing)\b/i.test(String(reply || "").trim());
}

function isSoftOutcomeDecline(text: string): boolean {
  return /\b(en vielä|ei vielä|ei nyt|ei ainakaan vielä|not yet|maybe later|later|not now|ei kiitos vielä|no not yet)\b/.test(normalize(text));
}

function previousAssistantWasOutcomeLike(text: string): boolean {
  return /\b(kuntotarkastus|tarkastus|arvio|kartoitus|tarjous|quote|estimate|inspection|book|booking|demo|ajanvaraus|varata aika|ilmainen arvio)\b/.test(String(text || "").toLowerCase());
}

function userAcceptedPreviousOutcomeOffer(lastUserText: string, previousAssistantText: string): boolean {
  if (!previousAssistantWasOutcomeLike(previousAssistantText)) return false;
  if (Boolean(normalizeBinaryLeadAnswer(lastUserText))) return true;
  return isBuyingSignal(lastUserText);
}

function shouldContinueSellingAfterOutcomeDecline(params: {
  lastUserText: string;
  previousAssistantText: string;
  postLeadWrapUpMode: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  leadCaptured: boolean;
}): boolean {
  const {
    lastUserText,
    previousAssistantText,
    postLeadWrapUpMode,
    userCorrectionActive,
    confusionRecoveryActive,
    greetingModeActive,
    pureInfoModeActive,
    leadCaptured,
  } = params;

  if (
    postLeadWrapUpMode ||
    leadCaptured ||
    userCorrectionActive ||
    confusionRecoveryActive ||
    greetingModeActive ||
    pureInfoModeActive
  ) {
    return false;
  }

  return isSoftOutcomeDecline(lastUserText) && previousAssistantWasOutcomeLike(previousAssistantText);
}

function inferProductTypeFromText(context: string): ProductType {
  const c = String(context || "").toLowerCase();
  if (/\b(event|tapahtuma|ticket|lippu|venue|paikka|aikataulu|date|klo|doors)\b/.test(c)) return "event";
  if (/\b(workout|treeni|valmennus|personal trainer|pt|jäsenyys|membership|class|kurssi)\b/.test(c)) return "fitness";
  if (/\b(size|koko|color|väri|materiaal|material|shipping|toimitus|delivery|return|palautus|warranty|takuu)\b/.test(c)) return "consumer_product";
  if (/\b(yritys|company|business|b2b|liid|lead|sales|asiakaspalvelu|support)\b/.test(c)) return "b2b_service";
  return "other";
}

function extractSalesProfileFromContext(context: string): SalesProfile {
  const c = String(context || "");
  const match =
    c.match(/SALES_PROFILE_JSON\s*:\s*({[\s\S]*?})/i) ||
    c.match(/json\s*({[\s\S]*?})\s*/i) ||
    c.match(/(?:\w+)?\s*({[\s\S]*?"productType"[\s\S]*?})\s*/i);

  if (!match?.[1]) return {};

  try {
    const p = JSON.parse(match[1]);
    return {
      productName: typeof p.productName === "string" ? p.productName : undefined,
      productType: typeof p.productType === "string" ? (p.productType as ProductType) : undefined,
      targetAudience: typeof p.targetAudience === "string" ? p.targetAudience : undefined,
      mainOutcome: typeof p.mainOutcome === "string" ? p.mainOutcome : undefined,
      topBenefits: Array.isArray(p.topBenefits) ? p.topBenefits.slice(0, 6) : undefined,
      commonObjections: Array.isArray(p.commonObjections) ? p.commonObjections.slice(0, 8) : undefined,
      ctaType: typeof p.ctaType === "string" ? p.ctaType : undefined,
      ctaUrl: typeof p.ctaUrl === "string" ? p.ctaUrl : undefined,
    };
  } catch {
    return {};
  }
}

function detectTurnIntent(lastUserText: string): TurnIntent {
  if (isContactIntent(lastUserText) || isDemoSignal(lastUserText)) return "contact";
  if (isPricingSignal(lastUserText)) return "pricing";
  if (isFeatureSignal(lastUserText)) return "features";
  if (isHowItWorksSignal(lastUserText)) return "how_it_works";
  if (isComparisonSignal(lastUserText)) return "comparison";
  if (isObjectionSignal(lastUserText)) return "objection";
  if (isBuyingSignal(lastUserText)) return "buying_signal";
  if (/\b(mitä palvelu|mitä te tarjo|mitä teette|mitä te teette|mitä kaikkea te|mitä tämä sisält|miten tämä toimii|what services|what do you (offer|do)|what('s| is) included|how does (this|it) work)\b/i.test(String(lastUserText || "").toLowerCase())) {
    return "generic_info";
  }
  if (/[?]/.test(lastUserText)) return "generic_info";
  return "other";
}

function inferDiscoveryFocus(params: {
  messages: any[];
  lastUserText: string;
  productType: ProductType;
  turnIntent: TurnIntent;
}): { focus: DiscoveryFocus; known: DiscoveryKnown } {
  const { messages, productType, turnIntent } = params;
  const allUserText = messages
    .filter((m: any) => m?.role === "user")
    .map((m: any) => String(m?.content || ""))
    .join("\n")
    .toLowerCase();

  const known: DiscoveryKnown = {
    goalKnown: /\b(liid|lead|myynt|sales|support|asiakaspalvelu|tuki|varaus|booking)\b/.test(allUserText),
    currentFlowKnown: /\b(nyky|tällä hetkellä|currently|meillä on|we use|käytössä|use)\b/.test(allUserText),
    volumeKnown: /\b\d+\b/.test(allUserText) || /\b(viikossa|kuussa|päivässä|per week|per month|per day|tickets|lippu|kysymystä|messages)\b/.test(allUserText),
    painImpactKnown: /\b(ongelm|haaste|hitaita|slow|menet|lost|kallis|cost|ärsyttävä|frustrat|kuorm|vanha|vuotaa)\b/.test(allUserText),
    timelineKnown: /\b(tällä viikolla|ensi viikko|kuukauden aikana|this week|next week|this month|asap|timeline)\b/.test(allUserText),
    stakeholderKnown: /\b(päättä|decision maker|boss|joht|owner|founder|finance|talous)\b/.test(allUserText),
    preferencesKnown: /\b(koko|size|väri|color|malli|style|materiaal|material|fit|istuvuus|budjetti|budget)\b/.test(allUserText),
    constraintsKnown: /\b(päivä|date|aika|time|paikka|location|toimitus|shipping|delivery|palautus|return)\b/.test(allUserText),
  };

  if (turnIntent === "contact") return { focus: "contact_or_demo", known };
  if (turnIntent === "pricing") return { focus: productType === "b2b_service" ? "decision_timeline" : "preferences", known };
  if (turnIntent === "features" || turnIntent === "how_it_works" || turnIntent === "comparison") {
    return { focus: productType === "b2b_service" ? "goal" : "preferences", known };
  }
  if (turnIntent === "objection") return { focus: "pain_impact", known };

  if (productType === "b2b_service") {
    if (!known.painImpactKnown) return { focus: "pain_impact", known };
    if (!known.goalKnown) return { focus: "goal", known };
    return { focus: "contact_or_demo", known };
  }

  if (!known.preferencesKnown) return { focus: "preferences", known };
  if (!known.constraintsKnown) return { focus: "constraints", known };
  return { focus: "contact_or_demo", known };
}

function shouldAskOutcomeAfterOpening(params: {
  productType: ProductType;
  turnIntent: ChatTurnIntent;
  userTurnCount: number;
  substantiveUserTurnCount: number;
  known: DiscoveryKnown;
  lastUserText: string;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  explicitContactOrDemo: boolean;
  explicitLeadInterest: boolean;
  leadCaptured: boolean;
  socialWellbeingTurn: boolean;
}): boolean {
  const {
    turnIntent,
    userTurnCount,
    substantiveUserTurnCount,
    known,
    lastUserText,
    greetingModeActive,
    pureInfoModeActive,
    explicitContactOrDemo,
    explicitLeadInterest,
    leadCaptured,
    socialWellbeingTurn,
  } = params;

  if (leadCaptured) return false;
  if (greetingModeActive || pureInfoModeActive || socialWellbeingTurn) return false;
  if (explicitContactOrDemo || explicitLeadInterest) return true;
  if (substantiveUserTurnCount < 2 || substantiveUserTurnCount > 8 || userTurnCount > 12) return false;
  if (isClarificationOrInterruption(lastUserText)) return false;
  if (!hasRealBusinessSignal(lastUserText, turnIntent)) return false;
  return known.goalKnown || known.currentFlowKnown || known.painImpactKnown || known.volumeKnown;
}

function evaluateOutcomeReadiness(params: {
  lastUserText: string;
  turnIntent: ChatTurnIntent;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  noiseUserMessage: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  meaningfulLeadInterest: boolean;
  socialWellbeingTurn: boolean;
}): { ready: boolean; reason: string } {
  if (params.greetingModeActive) return { ready: false, reason: "greeting_mode" };
  if (params.noiseUserMessage) return { ready: false, reason: "noise_message" };
  if (params.userCorrectionActive) return { ready: false, reason: "user_correction" };
  if (params.confusionRecoveryActive) return { ready: false, reason: "confusion_recovery" };
  if (params.pureInfoModeActive) return { ready: false, reason: "pure_info_mode" };
  if (params.socialWellbeingTurn) return { ready: false, reason: "social_wellbeing_hold" };
  if (isGreetingOnlyMessage(params.lastUserText)) return { ready: false, reason: "small_talk_only" };
  if (isNeutralAcknowledgmentOnly(params.lastUserText)) return { ready: false, reason: "neutral_acknowledgment" };
  if (isWeakAffirmativeOnly(params.lastUserText)) return { ready: false, reason: "weak_affirmative_only" };
  if (isClarificationOrInterruption(params.lastUserText)) return { ready: false, reason: "clarification_or_interruption" };
  if (!hasRealBusinessSignal(params.lastUserText, params.turnIntent)) return { ready: false, reason: "no_business_signal" };
  if (params.explicitLeadInterest || params.explicitContactOrDemo) return { ready: true, reason: "explicit_interest" };
  if (params.meaningfulLeadInterest) return { ready: true, reason: "meaningful_interest" };
  return { ready: true, reason: "domain_signal" };
}

function applyDiscoveryGuardWithMemory(params: { initialFocus: DiscoveryFocus; memory: RouteSalesMemory }): DiscoveryFocus {
  const { initialFocus, memory } = params;
  if (memory.buyingStage === "ready") return "contact_or_demo";
  if (memory.buyingStage === "evaluating" && initialFocus === "goal") return "current_flow";
  return initialFocus;
}

function sentenceCount(text: string): number {
  const s = String(text || "").trim();
  if (!s) return 0;
  return s.replace(/\n+/g, " ").split(/(?<=[.!?。！？])\s+/).filter(Boolean).length;
}

function endsWithQuestion(text: string): boolean {
  return /[?？]\s*$/.test(String(text || "").trim());
}

function truncateToTwoSentences(text: string): string {
  const s = String(text || "").trim();
  if (!s) return s;
  const parts = s.replace(/\n+/g, " ").split(/(?<=[.!?。！？])\s+/).filter(Boolean);
  return parts.length <= 2 ? s : `${parts[0]} ${parts[1]}`.trim();
}

function detectUngroundedRiskClaims(reply: string, context: string) {
  const out = String(reply || "").toLowerCase();
  const ctx = String(context || "").toLowerCase();
  const checks: Array<{ key: string; outRe: RegExp; ctxHintRe: RegExp }> = [
    { key: "price_amount", outRe: /\b\d+(\s)?(€|eur|euro)\b/i, ctxHintRe: /(€|eur|euro|hinta|pricing|price)/i },
    { key: "integration", outRe: /\b(integraati|integration)\w*/i, ctxHintRe: /\b(integraati|integration)\w*/i },
    { key: "always_on_247", outRe: /\b24\s*\/\s*7\b|ympärivuorokaut/i, ctxHintRe: /\b24\s*\/\s*7\b|ympärivuorokaut|always on|around the clock/i },
  ];
  const reasons: string[] = [];
  for (const check of checks) {
    if (check.outRe.test(out) && !check.ctxHintRe.test(ctx)) reasons.push(check.key);
  }
  return { blocked: reasons.length > 0, reasons };
}

function detectUnsupportedNumbers(reply: string, context: string, lastUserText: string) {
  const nums = Array.from(new Set(String(reply || "").match(/\b\d{1,6}\b/g) || []));
  return {
    blocked: nums.some((n) => !String(context || "").includes(n) && !String(lastUserText || "").includes(n)),
    unsupported: nums.filter((n) => !String(context || "").includes(n) && !String(lastUserText || "").includes(n)),
  };
}

function extractKbDeliveryHint(context: string): string | undefined {
  for (const line of String(context || "").split(/\n/).map((l) => l.trim()).filter(Boolean)) {
    if (line.length > 240) continue;
    if (/\b(sähköpostiin|sähköpostilla|sähköpostitse|email|we('ll| will) send|lähetämme|24\s*h|arvio|kartoit|demo|varaus|booking)\b/i.test(line)) {
      return line.replace(/^[-*•]\s*/, "").trim();
    }
  }
  return undefined;
}

function hasLeadBookingHallucination(reply: string): boolean {
  return /\b(varattu|varausta|booked|vahvist|confirm(ed|ation)?|calendar invite|milloin .*sopii|when .*works|mikä kellonaika|what time|sovitaan\s+(aika|tapaaminen)|let('s| us) schedule)\b/i.test(
    String(reply || "")
  );
}

function isBinaryLeadQuestionLabel(label: string): boolean {
  return /^(kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|onko|voisitko|sopisiko|kävisikö|kayvisiko|would you like|are you interested|do you want|does that sound|shall we|want to|book|quote|inspection|demo)/i.test(
    normalize(label)
  );
}

function isLocationLikeLeadText(text: string): boolean {
  return /\b(missä|missa|missä päin|missa pain|alue|alueella|paikkakunta|kaupunki|city|town|area|location|where are you|where do you need)\b/i.test(
    normalize(text)
  );
}

function isTimingLikeLeadText(text: string): boolean {
  return /\b(milloin|ajankohta|aika|päivä|paiva|päivänä|paivana|viikko|week|when|date|time|timing|schedule|sopii|sopisi|works|availability)\b/i.test(
    normalize(text)
  );
}

function isContactLikeLeadText(text: string): boolean {
  return /\b(sähköposti|sahkoposti|sposti|email|mail address|puhelin|numero|phone|number|contact|yhteystiedot|yhteystieto)\b/i.test(
    normalize(text)
  );
}

function isOutcomeLikeBinaryAssistantQuestion(text: string): boolean {
  if (!/[?？]/.test(String(text || ""))) return false;
  return /\b(kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|onko|voisitko|sopisiko|kävisikö|kayvisiko|would you|do you want|are you interested|does that sound|want to|book|varata|tarkastus|inspection|demo|quote|arvio)\b/i.test(
    normalize(text)
  );
}

function getExistingLeadQuestionAnswers(memory: RouteSalesMemory): Record<string, string> {
  const raw = memory.leadQuestionAnswers;
  return raw && typeof raw === "object" ? raw : {};
}

function normalizeBinaryLeadAnswer(value: string): string | null {
  const n = normalize(value);
  if (/^(kyllä|kylla|joo|juu|jep|jees|ok|okei|yes|yep|yeah|sure|absolutely|totta kai|tottakai|of course)$/i.test(n)) return String(value || "").trim();
  if (/^(ei|en|ei kiitos|en kiitos|no|nope|not now|maybe later)$/i.test(n)) return String(value || "").trim();
  return null;
}

function looksLikeBinaryAnswerText(value: string): boolean {
  return Boolean(normalizeBinaryLeadAnswer(value)) || isWeakAffirmativeOnly(value);
}

function isClarificationOrInterruption(text: string): boolean {
  const t = String(text || "").trim();
  if (!t) return true;
  if (isNoiseOnlyMessage(t) || isGreetingOnlyMessage(t)) return true;
  if (isNeutralAcknowledgmentOnly(t) || isWeakAffirmativeOnly(t)) return true;
  if (userExpressesFactualCorrection(t) || userExpressesConfusionOrMetaComplaint(t)) return true;
  if (userMessageLooksLikeGenuineQuestionOrObjection(t)) return true;
  return /^(mikä|mitä|miten|miksi|milloin|missä|kuka|what|why|how|when|where|who|can you|could you)\b/i.test(normalize(t));
}

function hasTimingSignal(text: string): boolean {
  const n = normalize(text);
  return /\b(today|tomorrow|tonight|this week|next week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|päivä|paiva|viikko|kuukausi|aamu|ilta|ensi|huomenna|tänään|tanaan|maanantai|tiistai|keskiviikko|torstai|perjantai|lauantai|sunnuntai|loppuviikosta|ensi viikolla)\b/i.test(n) || /\b\d{1,2}([:.]\d{2})?\b/.test(n);
}

function hasLocationSignal(text: string): boolean {
  const n = normalize(text);
  if (/\b(city|town|district|area|region|location|kaupunki|paikkakunta|alue|seutu|osoite)\b/i.test(n)) return true;
  if (/[?？]/.test(text)) return false;
  const words = n.split(/\s+/).filter(Boolean);
  if (words.length >= 1 && words.length <= 4) {
    const first = words[0] || "";
    if (!/^(mikä|mitä|miten|miksi|milloin|missä|what|why|how|when|where)\b/i.test(first)) return true;
  }
  return false;
}

function isSubstantiveFreeTextAnswer(text: string): boolean {
  const t = String(text || "").trim();
  if (t.length < 8) return false;
  if (isClarificationOrInterruption(t)) return false;
  if (extractContactInfo(t).email || extractPhoneFromText(t)) return false;
  const words = normalize(t).split(/\s+/).filter(Boolean);
  return words.length >= 3;
}

function inferConfiguredLeadQuestionAnswerType(params: { questionLabel: string; previousAssistantText?: string }): "binary" | "timing" | "location" | "contact" | "free_text" {
  const label = String(params.questionLabel || "").trim();
  const assistant = String(params.previousAssistantText || "").trim();
  if (isContactLikeLeadText(label) || isContactLikeLeadText(assistant)) return "contact";
  if (isTimingLikeLeadText(label) || isTimingLikeLeadText(assistant)) return "timing";
  if (isLocationLikeLeadText(label) || isLocationLikeLeadText(assistant)) return "location";
  if (isBinaryLeadQuestionLabel(label) || isOutcomeLikeBinaryAssistantQuestion(assistant)) return "binary";
  return "free_text";
}

function isValidConfiguredLeadAnswerForQuestion(params: {
  question: LeadQuestionLike;
  lastUserText: string;
  previousAssistantText: string;
}): { valid: boolean; answerType: "binary" | "timing" | "location" | "contact" | "free_text"; reason: string } {
  const answerType = inferConfiguredLeadQuestionAnswerType({
    questionLabel: String(params.question?.label || ""),
    previousAssistantText: params.previousAssistantText,
  });

  const t = String(params.lastUserText || "").trim();
  if (!t) return { valid: false, answerType, reason: "empty" };

  if (answerType === "binary") {
    const normalized = normalizeBinaryLeadAnswer(t);
    return normalized
      ? { valid: true, answerType, reason: "valid_binary_answer" }
      : { valid: false, answerType, reason: "invalid_binary_answer" };
  }

  if (isClarificationOrInterruption(t)) return { valid: false, answerType, reason: "clarification_or_interruption" };

  if (answerType === "timing") {
    if (extractContactInfo(t).email || extractPhoneFromText(t)) return { valid: false, answerType, reason: "contact_not_valid_timing_answer" };
    return hasTimingSignal(t)
      ? { valid: true, answerType, reason: "valid_timing_answer" }
      : { valid: false, answerType, reason: "missing_timing_signal" };
  }

  if (answerType === "location") {
    if (looksLikeBinaryAnswerText(t)) return { valid: false, answerType, reason: "binary_not_valid_location_answer" };
    if (extractContactInfo(t).email || extractPhoneFromText(t)) return { valid: false, answerType, reason: "contact_not_valid_location_answer" };
    return hasLocationSignal(t)
      ? { valid: true, answerType, reason: "valid_location_answer" }
      : { valid: false, answerType, reason: "missing_location_signal" };
  }

  if (answerType === "contact") {
    const email = extractContactInfo(t).email;
    const phone = extractPhoneFromText(t);
    return (email && isValidEmail(email)) || (phone && isValidPhone(phone))
      ? { valid: true, answerType, reason: "valid_contact_answer" }
      : { valid: false, answerType, reason: "invalid_contact_answer" };
  }

  return isSubstantiveFreeTextAnswer(t)
    ? { valid: true, answerType, reason: "valid_free_text_answer" }
    : { valid: false, answerType, reason: "invalid_free_text_answer" };
}

function isValidStoredConfiguredLeadAnswer(params: { question: LeadQuestionLike; answer: string }): boolean {
  return isValidConfiguredLeadAnswerForQuestion({
    question: params.question,
    lastUserText: params.answer,
    previousAssistantText: "",
  }).valid;
}

function areConfiguredLeadQuestionsValidlyComplete(activeQs: LeadQuestionLike[], memory: RouteSalesMemory): boolean {
  if (!Array.isArray(activeQs) || activeQs.length === 0) return true;
  return activeQs.every((q) => {
    const answer = String(memory.leadQuestionAnswers?.[q.id] || "").trim();
    return Boolean(answer) && isValidStoredConfiguredLeadAnswer({ question: q, answer });
  });
}

function getNextValidConfiguredLeadQuestion(activeQs: LeadQuestionLike[], memory: RouteSalesMemory): LeadQuestionLike | null {
  for (const q of activeQs) {
    const answer = String(memory.leadQuestionAnswers?.[q.id] || "").trim();
    if (!answer) return q;
    if (!isValidStoredConfiguredLeadAnswer({ question: q, answer })) return q;
  }
  return null;
}

function mergeDirectLeadQuestionAnswer(params: { memory: RouteSalesMemory; question: LeadQuestionLike; answer: string }): RouteSalesMemory {
  const existingAnswers = getExistingLeadQuestionAnswers(params.memory);
  const normalizedBinary = isBinaryLeadQuestionLabel(params.question.label)
    ? normalizeBinaryLeadAnswer(params.answer)
    : null;
  const nextAnswer = String(normalizedBinary ?? params.answer ?? "").trim();
  return mergeSalesMemory(params.memory, {
    leadQuestionAnswers: {
      ...existingAnswers,
      [params.question.id]: nextAnswer,
    },
    currentLeadQuestionId: undefined,
  }) as RouteSalesMemory;
}

function resolveAlignedConfiguredLeadQuestion(params: {
  activeQs: LeadQuestionLike[];
  memory: RouteSalesMemory;
  previousAssistantText: string;
  lastUserText: string;
}): LeadQuestionLike | null {
  void params.lastUserText;
  if (!Array.isArray(params.activeQs) || params.activeQs.length === 0) return null;
  const currentLeadQuestionId = String(params.memory.currentLeadQuestionId || "").trim();
  const existingAnswers = getExistingLeadQuestionAnswers(params.memory);
  const currentQuestion = currentLeadQuestionId
    ? params.activeQs.find((q) => q.id === currentLeadQuestionId) || null
    : null;
  const inFlightQuestion = currentQuestion && !String(existingAnswers[currentQuestion.id] || "").trim() ? currentQuestion : null;
  if (!inFlightQuestion) return null;

  const assistantText = String(params.previousAssistantText || "").trim();
  if (!assistantText) return null;

  const label = String(inFlightQuestion.label || "").trim();
  const assistantNorm = normalize(assistantText);
  const labelNorm = normalize(label);
  const assistantLoose = normalizeCompact(assistantText);
  const labelLoose = normalizeCompact(label);

  if (labelNorm && assistantNorm.includes(labelNorm)) return inFlightQuestion;
  if (labelLoose && assistantLoose.includes(labelLoose)) return inFlightQuestion;
  return null;
}

function getNextConfiguredLeadQuestionState(
  activeQs: LeadQuestionLike[],
  memory: RouteSalesMemory
): ConfiguredLeadQuestionState {
  const skippedAnswered: Array<{ id: string; label: string; answer: string }> = [];

  for (const q of activeQs) {
    const answer = String(memory.leadQuestionAnswers?.[q.id] || "").trim();
    if (!answer) {
      return { nextQuestion: q, skippedAnswered };
    }
    if (!isValidStoredConfiguredLeadAnswer({ question: q, answer })) {
      return { nextQuestion: q, skippedAnswered };
    }
    skippedAnswered.push({ id: q.id, label: q.label, answer });
  }

  return { nextQuestion: null, skippedAnswered };
}

function assistantQuestionMatchesStructuredLeadType(params: {
  answerType: StructuredLeadAnswerType;
  assistantText: string;
  questionLabel: string;
}): boolean {
  const assistantText = String(params.assistantText || "").trim();
  const questionLabel = String(params.questionLabel || "").trim();
  const assistantNorm = normalize(assistantText);
  const questionLabelNorm = normalize(questionLabel);
  const assistantLoose = normalizeCompact(assistantText);
  const questionLabelLoose = normalizeCompact(questionLabel);

  if (params.answerType === "binary") {
    return (
      ((questionLabelNorm.length > 0 && assistantNorm.includes(questionLabelNorm)) ||
        (questionLabelLoose.length > 0 && assistantLoose.includes(questionLabelLoose))) &&
      (isOutcomeLikeBinaryAssistantQuestion(assistantText) ||
        isBinaryLeadQuestionLabel(assistantText) ||
        isBinaryLeadQuestionLabel(questionLabel))
    );
  }

  if (params.answerType === "location") {
    return previousAssistantAskedLocationQuestion(assistantText) || isLocationLikeLeadText(assistantText) || isLocationLikeLeadText(questionLabel);
  }

  if (params.answerType === "timing") {
    return isTimingLikeLeadText(assistantText) || isTimingLikeLeadText(questionLabel);
  }

  return previousAssistantAskedContactCapture(assistantText) || isContactLikeLeadText(assistantText) || isContactLikeLeadText(questionLabel);
}

function normalizeStructuredLeadPrefillAnswer(params: {
  answerType: StructuredLeadAnswerType;
  value: string;
}): string | null {
  const value = String(params.value || "").trim();
  if (!value) return null;

  if (params.answerType === "binary") {
    return normalizeBinaryLeadAnswer(value);
  }

  if (params.answerType === "timing") {
    if (/[?？]/.test(value)) return null;
    if (extractContactInfo(value).email || extractPhoneFromText(value)) return null;
    return hasTimingSignal(value) ? value : null;
  }

  if (params.answerType === "location") {
    if (/[?？]/.test(value)) return null;
    if (looksLikeBinaryAnswerText(value)) return null;
    if (extractContactInfo(value).email || extractPhoneFromText(value)) return null;
    if (!hasLocationSignal(value)) return null;

    const words = normalize(value).split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > 4) return null;
    if (/\d/.test(value)) return null;
    return value;
  }

  const email = extractContactInfo(value).email;
  if (email && isValidEmail(email)) return email;
  const phone = extractPhoneFromText(value);
  if (phone && isValidPhone(phone)) return phone;
  return null;
}

function findStructuredLeadPrefillCandidate(params: {
  question: LeadQuestionLike;
  messages: Array<{ role?: string; content?: unknown }>;
}): StructuredLeadPrefillCandidate | null {
  const answerType = inferConfiguredLeadQuestionAnswerType({
    questionLabel: String(params.question?.label || ""),
    previousAssistantText: "",
  });

  if (answerType === "free_text") return null;

  const recentMessages = (Array.isArray(params.messages) ? params.messages : []).slice(-18);
  for (let i = recentMessages.length - 1; i >= 0; i -= 1) {
    const userMessage = recentMessages[i];
    if (userMessage?.role !== "user") continue;

    const sourceUserText = String(userMessage?.content || "").trim();
    if (!sourceUserText) continue;

    let sourceAssistantText = "";
    for (let j = i - 1; j >= 0; j -= 1) {
      if (recentMessages[j]?.role === "assistant") {
        sourceAssistantText = String(recentMessages[j]?.content || "").trim();
        break;
      }
    }

    const normalizedAnswer = normalizeStructuredLeadPrefillAnswer({
      answerType,
      value: sourceUserText,
    });
    if (!normalizedAnswer) continue;

    const promptedByAssistant = assistantQuestionMatchesStructuredLeadType({
      answerType,
      assistantText: sourceAssistantText,
      questionLabel: params.question.label,
    });

    if (answerType !== "contact" && !promptedByAssistant) continue;

    return {
      answer: normalizedAnswer,
      answerType,
      sourceUserText,
      sourceAssistantText,
      reason: promptedByAssistant ? "recent_structured_reply" : "recent_contact_reply",
    };
  }

  return null;
}

function applyStructuredConfiguredLeadPrefills(params: {
  activeQs: LeadQuestionLike[];
  memory: RouteSalesMemory;
  messages: Array<{ role?: string; content?: unknown }>;
}): {
  memory: RouteSalesMemory;
  applied: Array<StructuredLeadPrefillCandidate & { questionId: string; questionLabel: string }>;
  nextState: ConfiguredLeadQuestionState;
  completed: boolean;
} {
  let memory = params.memory;
  const applied: Array<StructuredLeadPrefillCandidate & { questionId: string; questionLabel: string }> = [];

  for (let i = 0; i < params.activeQs.length; i += 1) {
    const nextState = getNextConfiguredLeadQuestionState(params.activeQs, memory);
    if (!nextState.nextQuestion) {
      return {
        memory: mergeSalesMemory(memory, { leadQuestionFlowCompleted: true }) as RouteSalesMemory,
        applied,
        nextState,
        completed: true,
      };
    }

    const candidate = findStructuredLeadPrefillCandidate({
      question: nextState.nextQuestion,
      messages: params.messages,
    });

    if (!candidate) {
      const completed = areConfiguredLeadQuestionsValidlyComplete(params.activeQs, memory);
      return {
        memory: mergeSalesMemory(memory, { leadQuestionFlowCompleted: completed }) as RouteSalesMemory,
        applied,
        nextState,
        completed,
      };
    }

    memory = mergeDirectLeadQuestionAnswer({
      memory,
      question: nextState.nextQuestion,
      answer: candidate.answer,
    });

    applied.push({
      ...candidate,
      questionId: nextState.nextQuestion.id,
      questionLabel: nextState.nextQuestion.label,
    });
  }

  const nextState = getNextConfiguredLeadQuestionState(params.activeQs, memory);
  const completed = areConfiguredLeadQuestionsValidlyComplete(params.activeQs, memory);
  return {
    memory: mergeSalesMemory(memory, { leadQuestionFlowCompleted: completed }) as RouteSalesMemory,
    applied,
    nextState,
    completed,
  };
}

function evaluateSmartOutcomeStep(params: {
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  socialWellbeingTurn: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  meaningfulLeadInterest: boolean;
  substantiveUserTurnCount: number;
  userTurnCount: number;
  hasRealBusinessSignal: boolean;
  userDescribesProblemState: boolean;
  shouldAskOutcomeAfterOpening: boolean;
  discoveryEngaged: boolean;
  leadQuestionFlowUnlocked: boolean;
  currentLeadQuestionId: boolean;
  awaitingLeadContactCapture: boolean;
  outcomeAskedAtTurn?: number;
  outcomeAcceptedAtTurn?: number;
  outcomeDeclinedAtTurn?: number;
  directAnswerFirstActive: boolean;
  leadCaptured: boolean;
}): SmartOutcomeDecision {
  if (params.leadCaptured) return { allow: false, reason: "lead_already_captured" };
  if (params.awaitingLeadContactCapture) return { allow: false, reason: "awaiting_contact_capture" };
  if (params.currentLeadQuestionId || params.leadQuestionFlowUnlocked) return { allow: false, reason: "configured_flow_active" };
  if (params.directAnswerFirstActive) return { allow: false, reason: "direct_answer_first" };
  if (params.greetingModeActive) return { allow: false, reason: "greeting_mode" };
  if (params.pureInfoModeActive) return { allow: false, reason: "pure_info_mode" };
  if (params.socialWellbeingTurn) return { allow: false, reason: "social_wellbeing" };
  if (params.userCorrectionActive) return { allow: false, reason: "user_correction" };
  if (params.confusionRecoveryActive) return { allow: false, reason: "confusion_recovery" };

  if (
    typeof params.outcomeAcceptedAtTurn === "number" &&
    params.userTurnCount - params.outcomeAcceptedAtTurn <= 2
  ) {
    return { allow: false, reason: "outcome_recently_accepted" };
  }

  if (
    typeof params.outcomeDeclinedAtTurn === "number" &&
    params.userTurnCount - params.outcomeDeclinedAtTurn <= 2
  ) {
    return { allow: false, reason: "outcome_recently_declined" };
  }

  if (
    typeof params.outcomeAskedAtTurn === "number" &&
    params.userTurnCount - params.outcomeAskedAtTurn <= 1
  ) {
    return { allow: false, reason: "outcome_recently_asked" };
  }

  if (params.explicitContactOrDemo || params.explicitLeadInterest) {
    return { allow: true, reason: "explicit_interest" };
  }

  if (!params.hasRealBusinessSignal) return { allow: false, reason: "no_business_signal" };

  if (params.meaningfulLeadInterest && (params.discoveryEngaged || params.substantiveUserTurnCount >= 1)) {
    return { allow: true, reason: "meaningful_interest" };
  }

  if (
    params.shouldAskOutcomeAfterOpening &&
    (params.discoveryEngaged || params.userDescribesProblemState || params.substantiveUserTurnCount >= 2)
  ) {
    return { allow: true, reason: "natural_outcome_window" };
  }

  if (params.userDescribesProblemState && params.substantiveUserTurnCount >= 2) {
    return { allow: true, reason: "problem_signal_with_momentum" };
  }

  return { allow: false, reason: "insufficient_momentum" };
}

function chooseTurnOrchestrationBranch(params: {
  terminalLeadCaptureEligible: boolean;
  directAnswerFirstActive: boolean;
  configuredFlowActive: boolean;
  smartOutcomeAllowed: boolean;
}): TurnOrchestrationBranch {
  if (params.terminalLeadCaptureEligible) return "terminal_lead_capture";
  if (params.directAnswerFirstActive) return "direct_answer_first";
  if (params.configuredFlowActive) return "configured_flow";
  if (params.smartOutcomeAllowed) return "smart_outcome";
  return "discovery";
}

function buildDeterministicConfiguredLeadQuestionReply(replyLang: "fi" | "en", questionLabel: string): string {
  if (replyLang === "fi") return `Selvä — ${String(questionLabel || "").trim()}`;
  return `Got it — ${String(questionLabel || "").trim()}`;
}

function buildDeterministicLeadContactCaptureReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Mahtavaa! Heitä sposti tai puhelinnumero niin saadaan tää liikkeelle?"
    : "Awesome! Drop your email or phone number and we'll get this rolling?";
}

function previousAssistantAskedContactCapture(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  const n = normalize(raw);
  if (!/\b(sähköposti|sahkoposti|sposti|puhelin|puhelinnumero|email|phone|number|contact)\b/i.test(n)) {
    return false;
  }

  return (
    /[?？]/.test(raw) ||
    /\b(laita|heitä|anna|jätä|jata|share|drop|send|give|mikä|mika|what|which|best)\b/i.test(n)
  );
}

function buildDeterministicGreetingReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Moi! Miten mä voin jeesata sua tänään?"
    : "Hey! How can I help you today?";
}

function previousAssistantAskedLocationQuestion(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || !/[?？]/.test(raw)) return false;
  const n = normalize(raw);
  return /\b(missä|missa|missä päin|missa pain|millä alueella|milla alueella|where are you|which area|what area|what city|which city|location)\b/i.test(
    n
  );
}

function buildDeterministicNeedAfterLocationReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Selvä. Mikä juttu siellä ois ajankohtaisin saada kuntoon just nyt?"
    : "Got it. What’s the main thing you’d want to get sorted there right now?";
}

function buildDeterministicBusinessNarrowingQuestion(params: {
  replyLang: "fi" | "en";
  turnIntent: TurnIntent;
  context: string;
  lastUserText?: string;
  previousAssistantText?: string;
}): string {
  const ctx = String(params.context || "").toLowerCase();
  const last = String(params.lastUserText || "");
  const lastNorm = normalize(last);
  const prevNorm = normalize(params.previousAssistantText || "");
  const previousWasGenericNarrowing =
    /\b(mikä osa tästä olisi sulle ajankohtaisin ratkaista juuri nyt|mikä ois sulle ajankohtaisinta tässä just nyt|which part of this would be the most relevant for you to solve right now|what would be the most relevant thing for you right now)\b/i.test(
      prevNorm
    );

  if (userDescribesProblemState(last) || previousWasGenericNarrowing) {
    return params.replyLang === "fi"
      ? "Mikä tossa huolettaa sua eniten just nyt?"
      : "What worries you most about this right now?";
  }

  if (/\b(kestä|durab|pitkäikä|long lasting|huoleton|maintenance)\b/i.test(lastNorm)) {
    return params.replyLang === "fi"
      ? "Onko sulle tärkeintä kestävyys, huolettomuus vai ulkonäkö?"
      : "Is durability, low maintenance, or looks the biggest thing for you?";
  }

  if (hasTimingSignal(last)) {
    return params.replyLang === "fi"
      ? "Miten kiire tää on sulle oikeesti?"
      : "How urgent is this for you really?";
  }

  if (/\b(katto|roof|remontti|repair|replacement|tiilikatto|peltikatto)\b/i.test(lastNorm)) {
    return params.replyLang === "fi"
      ? "Onko sulle tärkeämpää pitkä käyttöikä, ulkonäkö vai se että tää saadaan hoidettua nopeesti?"
      : "Is long lifespan, looks, or getting this done quickly more important to you?";
  }

  if (params.turnIntent === "pricing") {
    return params.replyLang === "fi"
      ? "Onko sulle tässä tärkeämpää hinta, toteutus vai aikataulu?"
      : "Is price, implementation, or timeline the biggest priority for you here?";
  }

  if (params.turnIntent === "objection") {
    return params.replyLang === "fi"
      ? "Mikä tässä mietityttää sua eniten juuri nyt?"
      : "What’s the main thing you’re unsure about right now?";
  }

  if (params.turnIntent === "features" || params.turnIntent === "comparison") {
    return params.replyLang === "fi"
      ? "Mikä ominaisuus tai ero olisi sulle tässä tärkein?"
      : "Which feature or difference matters most to you here?";
  }

  if (/\b(hinta|palvelu|toimitus|asennus|aikataulu|vertailu|käyttöönotto|ongelma|ratkaisu)\b/.test(ctx)) {
    return params.replyLang === "fi"
      ? "Mikä osa tästä olisi sulle ajankohtaisin ratkaista juuri nyt?"
      : "Which part of this would be the most relevant for you to solve right now?";
  }

  return params.replyLang === "fi"
    ? "Mikä ois sulle ajankohtaisinta tässä just nyt?"
    : "What would be the most relevant thing for you right now?";
}

function buildDeterministicBusinessNarrowingReply(params: {
  replyLang: "fi" | "en";
  turnIntent: TurnIntent;
  context: string;
  socialAck?: boolean;
  lastUserText?: string;
  previousAssistantText?: string;
}): string {
  const q = buildDeterministicBusinessNarrowingQuestion({
    replyLang: params.replyLang,
    turnIntent: params.turnIntent,
    context: params.context,
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
  });

  if (params.socialAck) {
    return params.replyLang === "fi" ? `Hyvä kuulla. ${q}` : `Good to hear. ${q}`;
  }

  return params.replyLang === "fi" ? `Ymmärrän. ${q}` : `Got it. ${q}`;
}

function isSyntheticLeadCompletionLikeReply(reply: string): boolean {
  const n = normalize(reply);
  return /\b(kiitos|thank you|all set|laitetaan.*eteenpäin|laitetaan.*tulille|tiimi.*ottaa yhteyttä|we('ll| will) (follow up|reach out)|saat pian|you('re| are) all set)\b/i.test(n);
}

function buildConfiguredLeadQuestionGuard(params: {
  gateActive: boolean;
  activeLeadQs: LeadQuestionLike[];
  memory: RouteSalesMemory;
  replyLang: "fi" | "en";
}): string {
  if (!params.gateActive || !Array.isArray(params.activeLeadQs) || params.activeLeadQs.length === 0) return "";

  const answers = getExistingLeadQuestionAnswers(params.memory);
  const next = getNextValidConfiguredLeadQuestion(params.activeLeadQs, params.memory);
  const ordered = params.activeLeadQs
    .map((q, index) => {
      const answer = String(answers[q.id] || "").trim();
      return `${index + 1}. ${q.label} [${answer ? `answered="${answer}"` : "unanswered"}]`;
    })
    .join(" | ");

  return [
    "CONFIGURED_LEAD_QUESTION_FLOW:",
    `Configured questions in order: ${ordered}`,
    `Next exact configured question: ${next ? `"${next.label}"` : "none"}`,
    params.replyLang === "fi"
      ? "RULES: Älä ohita, järjestä uudelleen tai keksi configured lead questioneita itse."
      : "RULES: Do not skip, reorder, or invent configured lead questions.",
    params.replyLang === "fi"
      ? "Short yes/no answers are valid only for yes/no-shaped configured questions."
      : "Short yes/no answers are valid only for yes/no-shaped configured questions.",
    params.replyLang === "fi"
      ? "Never ask for email or phone before configured lead questions are complete."
      : "Never ask for email or phone before configured lead questions are complete.",
  ].join("\n");
}

function isExplicitBookingIntent(text: string): boolean {
  const t = String(text || "").toLowerCase();
  return (
    /\b(voinko varata|haluan varata|varata ajan|varauslinkki|varauslink|lähetä varaus|anna ajanvaraus|ajanvarauslinkki)\b/i.test(t) ||
    /\b(book an appointment|send (the )?booking link|booking link|share (the )?booking link)\b/i.test(t) ||
    /\b(varaa|book)\s+(an\s+)?(ajan|appointment|time|slot)\b/i.test(t)
  );
}

function isAffirmativeToBookingOffer(lastUserText: string, previousAssistantText: string): boolean {
  const u = String(lastUserText || "").trim().toLowerCase();
  if (u.length > 48) return false;
  const affirm =
    /^(kyllä|joo|jep|jees|ok|okei|yes|yep|yeah|sure|please)\s*[!.]?$/i.test(u) ||
    /^(kyllä|joo|yes|ok|sure)\s+kiitos\s*[!.]?$/i.test(u);
  if (!affirm) return false;
  return /varauslink|varauslinkki|booking link|share the booking|send the booking|haluatko.*varauslink|want me to share|shall i send|would you like.*booking|varata\s+ajan|varaa\s+aika|want\s+to\s+book|book\s+(an?\s+)?(time|appointment|slot)|napista\s+pääset\s+varaamaan/i.test(
    String(previousAssistantText || "").toLowerCase()
  );
}

const chatBodySchema = z.object({
  organizationId: z.string().trim().min(1).max(128).optional(),
  knowledge_source_ids: z.array(z.string().trim().min(1).max(128)).max(50).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        content: z.string().trim().min(1).max(8000),
      })
    )
    .min(1)
    .max(80),
});

function parseChatRequestBody(raw: unknown): ChatRequestBody | null {
  const parsed = chatBodySchema.safeParse(raw);
  if (!parsed.success) return null;
  return {
    messages: parsed.data.messages,
    knowledge_source_ids: parsed.data.knowledge_source_ids ?? [],
    organizationId: parsed.data.organizationId ?? null,
  };
}

async function rewriteToPerfectTwoSentences(params: {
  replyLang: "fi" | "en";
  draft: string;
  mustEndWithQuestion?: boolean;
  lockedSecondSentence?: string;
  noQuestionAllowed?: boolean;
}) {
  const prompt = `Rewrite the draft into a short, natural, trustworthy human chat reply.
Language: ${params.replyLang}
Rules:
- Max 2 sentences.
- Sound like a real human, not customer support.
- If lockedSecondSentence exists, use it exactly as sentence 2.
- ${params.noQuestionAllowed ? "Do not end with a question." : params.mustEndWithQuestion ? "End with exactly one forward question." : "Use a question only if natural."}
- No markdown.
- No bullet points.
- No corporate filler.
Draft: ${params.draft}
LockedSecondSentence: ${String(params.lockedSecondSentence || "")}`;

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: prompt }],
    temperature: 0.2,
    max_tokens: 180,
  });

  return String(completion.choices[0].message.content || params.draft).trim();
}

async function buildModelReply(params: {
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  lastUserText: string;
  context: string;
  replyLang: "fi" | "en";
  turnIntent: TurnIntent;
  discoveryFocus: DiscoveryFocus;
  salesOutcomeMode: LoadedChatbotSalesConfig["mode"];
  socialWellbeingTurn: boolean;
  forbidOutcome: boolean;
  forbidBookingLanguage: boolean;
  mustAskFollowUp: boolean;
  configuredLeadQuestionGuard: string;
  postLeadWrapUpMode: boolean;
  leadCaptured: boolean;
}): Promise<string> {
  const asksServicesQuestion =
    /\b(mitä palvelu|mitä palveluita|mitä te tarjo|mitä teette|what services|what do you (offer|do)|what exactly do you do)\b/i.test(
      String(params.lastUserText || "").toLowerCase()
    );
  const humanIdentity = `You are a warm, sharp, funny, trustworthy HUMAN salesperson in chat.
You must sound like a real person, never like a bot or customer service macro.
Always reply in the same language as the user.
If the user writes Finnish, use natural spoken Finnish like: mä, sä, ois, just, nii, täs.
Always answer the user's real question first if VERIFIED_CONTEXT contains the answer or it can be directly inferred.
Never invent services, prices, timelines, booking status, delivery promises, or company facts.
Keep replies short: 1-2 sentences.
Before lead capture, replies should usually end with exactly one forward question.
Do not praise the user's problem.
Do not use stiff phrases like 'Tarjoamme', 'Autamme mielellämme', 'Great question', 'Voinko auttaa muulla tavalla'.
Straight Line System is your core: answer first, build certainty, then move one step forward with one sharp question.`;

  const stateBlock = `
STATE:
- salesOutcomeMode: ${params.salesOutcomeMode}
- turnIntent: ${params.turnIntent}
- discoveryFocus: ${params.discoveryFocus}
- socialWellbeingTurn: ${params.socialWellbeingTurn ? "yes" : "no"}
- forbidOutcome: ${params.forbidOutcome ? "yes" : "no"}
- forbidBookingLanguage: ${params.forbidBookingLanguage ? "yes" : "no"}
- mustAskFollowUp: ${params.mustAskFollowUp ? "yes" : "no"}
- postLeadWrapUpMode: ${params.postLeadWrapUpMode ? "yes" : "no"}
- leadCaptured: ${params.leadCaptured ? "yes" : "no"}
`;

  const instructions = [
    params.socialWellbeingTurn
      ? "User just gave a social wellbeing reply. Give a warm, human acknowledgment and then ONE domain-grounded narrowing question. Do NOT jump to outcome."
      : "",
    asksServicesQuestion
      ? "If the user asks what services you offer, do NOT reply with only a generic narrowing question. Answer with concrete verified service/category info first. If the exact service list is not visible in VERIFIED_CONTEXT, say that plainly and then ask one specific clarifier."
      : "",
    params.forbidOutcome
      ? "FORBIDDEN THIS TURN: do not push booking, demo, inspection, CTA, email capture, or any close. Stay in discovery."
      : "",
    params.forbidBookingLanguage
      ? "FORBIDDEN: do not mention buttons, booking links, booking times, or ask scheduling questions."
      : "",
    params.mustAskFollowUp
      ? "You MUST end with exactly one sharp forward question."
      : "Do not force a question if the lead was already captured this turn.",
    params.configuredLeadQuestionGuard,
  ]
    .filter(Boolean)
    .join("\n");

  const systemPrompt = `${humanIdentity}

VERIFIED_CONTEXT:
${params.context || "(no verified context)"}

${stateBlock}
${instructions}`;

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages: [{ role: "system", content: systemPrompt }, ...params.messages],
    temperature: 0.35,
    max_tokens: 180,
  });

  return String(completion.choices[0].message.content || "").trim();
}

/* ─────────────────────────────────────────────
   MAIN HANDLER
   ───────────────────────────────────────────── */

export async function POST(req: Request) {
  const isDev = process.env.NODE_ENV !== "production";
  let userTurnCount = 0;
  let substantiveUserTurnCount = 0;
  let chosenOrchestrationBranch: TurnOrchestrationBranch | null = null;
  let chosenOrchestrationReason = "not_evaluated";
  let finalAssistantResponseSource = "not_selected";
  const outcomeDebug = (params: {
    hypothesisId?: string;
    location?: string;
    message: string;
    data?: Record<string, unknown>;
  }) => {
    if (!isDev) return;

    try {
      const payload = {
        hypothesisId: params.hypothesisId ?? null,
        location: params.location ?? null,
        message: params.message,
        lastUserText: String(lastUserText || "").slice(0, 260),
        previousAssistantText: String(previousAssistantText || "").slice(0, 260),
        userTurnCount,
        substantiveUserTurnCount,
        currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
        leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
        leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
        leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
        leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
        leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
        awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
        outcomeAskedAtTurn: salesMemory.outcomeAskedAtTurn ?? null,
        outcomeAcceptedAtTurn: salesMemory.outcomeAcceptedAtTurn ?? null,
        outcomeDeclinedAtTurn: salesMemory.outcomeDeclinedAtTurn ?? null,
        chosenBranch: chosenOrchestrationBranch,
        reason: chosenOrchestrationReason,
        ...params.data,
      };
      console.log("[SMART_OUTCOME_DEBUG]", JSON.stringify(payload));
    } catch (error) {
      console.log("[SMART_OUTCOME_DEBUG]", params.message, { error: String(error) });
    }
  };

  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
  const token = authHeader?.split(" ")[1];
  if (!token) return NextResponse.json({ error: "Missing session token" }, { status: 401 });

  let sessionId: string | undefined;
  let widgetId: string | undefined;
  let activeOrganizationId: string | null = null;
  let usagePlan: string | null = null;
  let salesOutcomeConfig: LoadedChatbotSalesConfig = {
    enabled: false,
    mode: "none",
    leadFollowupMethod: "manual_email",
  };
  let salesMemory: RouteSalesMemory = {};

  try {
    await ensureSalesOutcomeColumns();
    await ensureConversationSalesMemoryColumn();
    const secret = new TextEncoder().encode(process.env.JWT_SECRET!);
    const { payload } = await jwtVerify(token, secret);
    sessionId = payload.sessionId as string;
    widgetId = payload.widgetId as string;
    if (!sessionId || !widgetId) throw new Error("Invalid Token Payload");
  } catch (error) {
    console.error("Token Verification Failed:", error);
    return NextResponse.json({ error: "Invalid or expired session token" }, { status: 401 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsedBody = parseChatRequestBody(rawBody);
  if (!parsedBody) return NextResponse.json({ error: "Invalid request body" }, { status: 400 });

  let outcomeSourceOwnerEmail: string | null = null;
  let organizationWebsiteUrl: string | null = null;

  try {
    const [chatbot] = await db.select().from(chatBotMetadata).where(eq(chatBotMetadata.id, widgetId!)).limit(1);
    if (!chatbot) return NextResponse.json({ error: "Chatbot not found" }, { status: 404 });

    outcomeSourceOwnerEmail = chatbot.user_email;
    activeOrganizationId = (chatbot as any)?.organization_id || null;

    salesOutcomeConfig = await loadChatbotSalesConfig({
      preloadedMetadata: {
        sales_outcome_enabled: (chatbot as any)?.sales_outcome_enabled ?? false,
        sales_outcome_mode: (chatbot as any)?.sales_outcome_mode ?? "none",
        sales_profile_json: (chatbot as any)?.sales_profile_json ?? null,
      },
    });

    if (activeOrganizationId) {
      const [metaRow] = await db
        .select({ website_url: metadata.website_url })
        .from(metadata)
        .where(eq(metadata.organization_id, activeOrganizationId))
        .limit(1);
      const w = String(metaRow?.website_url || "").trim();
      organizationWebsiteUrl = w.length > 0 ? w : null;
    }

    const [owner] = await db.select().from(user).where(eq(user.email, chatbot.user_email)).limit(1);
    const [orgBilling] = activeOrganizationId
      ? await db.select().from(organizationBilling).where(eq(organizationBilling.organization_id, activeOrganizationId)).limit(1)
      : [null];

    if (!owner) return NextResponse.json({ error: "Owner not found" }, { status: 404 });
    if (!activeOrganizationId) {
      return NextResponse.json(
        { error: "Upgrade required", ...(isDev ? { reason: "Missing chatbot.organization_id", widgetId, sessionId } : {}) },
        { status: 403 }
      );
    }

    const requestedOrganizationId = parsedBody.organizationId;
    if (requestedOrganizationId && requestedOrganizationId !== activeOrganizationId) {
      return NextResponse.json({ error: "Forbidden", ...(isDev ? { reason: "requested_organization_mismatch" } : {}) }, { status: 403 });
    }

    const ownerOrganizationMatches = String((owner as any)?.organization_id || "") === String(activeOrganizationId);
    let ownerMembershipActive = false;
    if (!ownerOrganizationMatches) {
      const [ownerMembership] = await db
        .select({ id: teamMembers.id })
        .from(teamMembers)
        .where(
          and(
            eq(teamMembers.user_email, String(chatbot.user_email || "")),
            eq(teamMembers.organization_id, String(activeOrganizationId)),
            eq(teamMembers.status, "active")
          )
        )
        .limit(1);
      ownerMembershipActive = Boolean(ownerMembership);
    }

    if (!(ownerOrganizationMatches || ownerMembershipActive)) {
      return NextResponse.json({ error: "Forbidden", ...(isDev ? { reason: "owner_no_org_access" } : {}) }, { status: 403 });
    }

    if (!orgBilling) {
      return NextResponse.json(
        {
          error: "Upgrade required",
          ...(isDev ? { reason: "Workspace billing not found", widgetId, sessionId, organization_id: activeOrganizationId } : {}),
        },
        { status: 403 }
      );
    }

    const workspaceHasChatAccess = hasWorkspaceChatAccess({
      plan: (orgBilling as any)?.plan ?? null,
      subscription_status: (orgBilling as any)?.subscription_status ?? null,
      cancel_at_period_end: (orgBilling as any)?.cancel_at_period_end ?? null,
      current_period_end: (orgBilling as any)?.current_period_end ?? null,
      trial_end: (orgBilling as any)?.trial_end ?? null,
    });

    if (!workspaceHasChatAccess) {
      return NextResponse.json(
        {
          error: "Upgrade required",
          ...(isDev
            ? {
                reason: "Workspace billing does not include active chat access",
                widgetId,
                sessionId,
                organization_id: activeOrganizationId,
                plan: (orgBilling as any)?.plan ?? null,
                subscription_status: (orgBilling as any)?.subscription_status ?? null,
              }
            : {}),
        },
        { status: 403 }
      );
    }

    usagePlan = String((orgBilling as any)?.plan || "");
    const usage = await getOrganizationMonthlyMessageUsage({ organizationId: activeOrganizationId });
    const overUsageLimit = isOrganizationOverMessageLimit({ plan: usagePlan, usage });
    if (overUsageLimit) return NextResponse.json({ error: "Monthly message limit reached" }, { status: 429 });
  } catch (error) {
    console.error("Pro validation error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }

  const rateLimitKey = `${widgetId || "unknown"}:${sessionId || "unknown"}:${getClientIpFromHeaders(req.headers)}`;
  const rateLimit = checkRateLimit({ scope: "chat-public", key: rateLimitKey, limit: 20, windowMs: 60_000 });
  if (!rateLimit.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSec) } }
    );
  }

  let { messages, knowledge_source_ids } = parsedBody;
  const lastMessage = messages[messages.length - 1];
  const lastUserText = String(lastMessage?.content || "");
  let previousAssistantText =
    Array.isArray(messages) && messages.length >= 2 && messages[messages.length - 2]?.role === "assistant"
      ? String(messages[messages.length - 2]?.content ?? "").trim()
      : "";
  const replyLang = resolveReplyLanguage({
    lastUserText,
    recentUserMessages: extractRecentUserMessages(messages, 10),
    acceptLanguageHeader: req.headers.get("accept-language"),
  });
  userTurnCount = Array.isArray(messages) ? messages.filter((m) => m.role === "user").length : 0;
  substantiveUserTurnCount = countSubstantiveUserTurns(messages);

  let presetAssistantReply: string | null = null;
  let leadCapturedThisTurn = false;
  let leadDuplicateThisTurn = false;
  let leadPersistAttemptedThisTurn = false;
  let leadPersistFailedThisTurn = false;
  let leadStepDeclinedThisTurn = false;
  let storedValidConfiguredAnswerThisTurn = false;
  let justCompletedConfiguredQuestionsThisTurn = false;
  let hasContactInfoInCurrentUserMessage = false;
  let mustAskContactCaptureNow = false;
  let deterministicContactCaptureChosen = false;
  let askedConfiguredQuestionIdThisTurn: string | null = null;
  let detectedLeadEmailCorrection = false;
  let emailCorrectionApplied = false;

  try {
    const [existingConv] = await db
      .select({ id: conversation.id, sales_memory_json: conversation.sales_memory_json })
      .from(conversation)
      .where(eq(conversation.id, sessionId!))
      .limit(1);

    salesMemory = (parseSalesMemory(existingConv?.sales_memory_json || null) || {}) as RouteSalesMemory;

    if (!existingConv) {
      const forwardedFor = req.headers.get("x-forwarded-for");
      const ip = forwardedFor ? forwardedFor.split(",")[0] : "Unknown IP";
      await db.insert(conversation).values({
        id: sessionId!,
        organization_id: activeOrganizationId,
        chatbot_id: widgetId!,
        visitor_ip: ip,
        name: `Asiakas (${ip})`,
        sales_memory_json: JSON.stringify({}),
      });
      salesMemory = {};
    }

    if (lastMessage?.role === "user") {
      await db.insert(messagesTable).values({
        conversation_id: sessionId!,
        role: "user",
        content: lastMessage.content,
      });

      salesMemory = mergeSalesMemory(
        salesMemory,
        extractSalesMemoryCandidate({
          lastUserMessage: lastUserText,
          recentUserMessages: extractRecentUserMessages(messages, 6),
          previousMemory: salesMemory,
        })
      ) as RouteSalesMemory;

      const activeLeadQs = getActiveLeadQuestions(salesOutcomeConfig) as LeadQuestionLike[];
      const gateActive = leadQuestionEmailGateActive(salesOutcomeConfig, activeLeadQs);
      const hadValidConfiguredCompletionBeforeThisTurn = areConfiguredLeadQuestionsValidlyComplete(activeLeadQs, salesMemory);
      const skipLeadAnswerApply = userExpressesFactualCorrection(lastUserText) || userExpressesConfusionOrMetaComplaint(lastUserText);

      if (gateActive) {
        const declinedConfiguredLeadStep = userDeclinedCurrentLeadStep({
          lastUserText,
          salesMemory,
          gateActive,
          activeQs: activeLeadQs,
          messages,
          skipBecauseCorrectionOrConfusion: skipLeadAnswerApply,
        });

        if (declinedConfiguredLeadStep) {
          leadStepDeclinedThisTurn = true;
          salesMemory = mergeSalesMemory(salesMemory, {
            currentLeadQuestionId: undefined,
            leadQuestionFlowUnlocked: false,
            leadQuestionFlowPaused: true,
            microCommitmentAffirmed: false,
          }) as RouteSalesMemory;
        } else if (!skipLeadAnswerApply) {
          const alignedConfiguredQuestion = resolveAlignedConfiguredLeadQuestion({
            activeQs: activeLeadQs,
            memory: salesMemory,
            previousAssistantText,
            lastUserText,
          });

          if (alignedConfiguredQuestion) {
            const validation = isValidConfiguredLeadAnswerForQuestion({
              question: alignedConfiguredQuestion,
              lastUserText,
              previousAssistantText,
            });
            outcomeDebug({
              hypothesisId: "H_ANSWER_STORE",
              location: "app/api/chat/public/route.ts:aligned-configured-validation",
              message: "[OUTCOME_TIMING_DEBUG] aligned configured answer validation",
              data: {
                branch: "aligned_validation",
                lastUserText: String(lastUserText || "").slice(0, 260),
                previousAssistantText: String(previousAssistantText || "").slice(0, 260),
                currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
                leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
                leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
                leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
                leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
                leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
                awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
                alignedQuestionId: alignedConfiguredQuestion.id,
                alignedQuestionLabel: alignedConfiguredQuestion.label,
                validationValid: validation.valid,
                validationReason: validation.reason,
                validationType: validation.answerType,
              },
            });

            if (validation.valid) {
              storedValidConfiguredAnswerThisTurn = true;
              salesMemory = mergeDirectLeadQuestionAnswer({
                memory: salesMemory,
                question: alignedConfiguredQuestion,
                answer: lastUserText,
              });
              outcomeDebug({
                hypothesisId: "H_ANSWER_STORE",
                location: "app/api/chat/public/route.ts:aligned-configured-stored",
                message: "[OUTCOME_TIMING_DEBUG] configured answer stored",
                data: {
                  branch: "aligned_answer_stored",
                  lastUserText: String(lastUserText || "").slice(0, 260),
                  previousAssistantText: String(previousAssistantText || "").slice(0, 260),
                  currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
                  leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
                  leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
                  leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
                  leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
                  leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
                  awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
                  alignedQuestionId: alignedConfiguredQuestion.id,
                  alignedQuestionLabel: alignedConfiguredQuestion.label,
                },
              });
            } else if (validation.reason === "clarification_or_interruption") {
              outcomeDebug({
                hypothesisId: "H_ANSWER_STORE",
                location: "app/api/chat/public/route.ts:aligned-configured-deferred",
                message: "configured flow kept active while direct answer takes priority",
                data: {
                  branch: "aligned_answer_deferred",
                  reason: validation.reason,
                  alignedQuestionId: alignedConfiguredQuestion.id,
                  alignedQuestionLabel: alignedConfiguredQuestion.label,
                },
              });
            } else {
              salesMemory = mergeSalesMemory(salesMemory, {
                currentLeadQuestionId: undefined,
                leadQuestionFlowPaused: true,
                leadQuestionFlowUnlocked: false,
              }) as RouteSalesMemory;
              outcomeDebug({
                hypothesisId: "H_ANSWER_STORE",
                location: "app/api/chat/public/route.ts:aligned-configured-rejected",
                message: "[OUTCOME_TIMING_DEBUG] configured answer rejected and flow paused",
                data: {
                  branch: "aligned_answer_rejected",
                  lastUserText: String(lastUserText || "").slice(0, 260),
                  previousAssistantText: String(previousAssistantText || "").slice(0, 260),
                  currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
                  leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
                  leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
                  leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
                  leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
                  leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
                  awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
                  alignedQuestionId: alignedConfiguredQuestion.id,
                  alignedQuestionLabel: alignedConfiguredQuestion.label,
                  validationReason: validation.reason,
                },
              });
            }
          } else {
            outcomeDebug({
              hypothesisId: "H_ANSWER_STORE",
              location: "app/api/chat/public/route.ts:aligned-configured-missing",
              message: "[OUTCOME_TIMING_DEBUG] no aligned configured question found for user answer",
              data: {
                branch: "aligned_missing",
                lastUserText: String(lastUserText || "").slice(0, 260),
                previousAssistantText: String(previousAssistantText || "").slice(0, 260),
                currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
                leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
                leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
                leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
                leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
                leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
                awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
              },
            });
          }
        }

        const prefillResult = applyStructuredConfiguredLeadPrefills({
          activeQs: activeLeadQs,
          memory: salesMemory,
          messages,
        });

        for (const applied of prefillResult.applied) {
          outcomeDebug({
            hypothesisId: "H_STRUCTURED_PREFILL",
            location: "app/api/chat/public/route.ts:structured-prefill-candidate",
            message: "structured prefill candidate found",
            data: {
              branch: "structured_prefill_candidate",
              reason: applied.reason,
              prefillQuestionId: applied.questionId,
              prefillQuestionLabel: applied.questionLabel,
              prefillAnswerType: applied.answerType,
              prefillAnswer: applied.answer,
              prefillSourceUserText: String(applied.sourceUserText || "").slice(0, 260),
              prefillSourceAssistantText: String(applied.sourceAssistantText || "").slice(0, 260),
            },
          });
          outcomeDebug({
            hypothesisId: "H_STRUCTURED_PREFILL",
            location: "app/api/chat/public/route.ts:structured-prefill-applied",
            message: "structured prefill applied",
            data: {
              branch: "structured_prefill_applied",
              reason: applied.reason,
              prefillQuestionId: applied.questionId,
              prefillQuestionLabel: applied.questionLabel,
              prefillAnswerType: applied.answerType,
              prefillAnswer: applied.answer,
            },
          });
        }

        salesMemory = prefillResult.memory;
        const nowComplete = prefillResult.completed;
        justCompletedConfiguredQuestionsThisTurn = !hadValidConfiguredCompletionBeforeThisTurn && nowComplete && storedValidConfiguredAnswerThisTurn;
        salesMemory = mergeSalesMemory(salesMemory, {
          leadQuestionFlowCompleted: nowComplete,
        }) as RouteSalesMemory;
        outcomeDebug({
          hypothesisId: "H_ANSWER_STORE",
          location: "app/api/chat/public/route.ts:configured-completion-state",
          message: "[OUTCOME_TIMING_DEBUG] configured completion state recalculated",
          data: {
            branch: "configured_completion_recalc",
            lastUserText: String(lastUserText || "").slice(0, 260),
            previousAssistantText: String(previousAssistantText || "").slice(0, 260),
            currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
            leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
            leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
            leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
            leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
            leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
            awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
            hadValidConfiguredCompletionBeforeThisTurn,
            nowComplete,
            justCompletedConfiguredQuestionsThisTurn,
            storedValidConfiguredAnswerThisTurn,
            nextConfiguredQuestionId: prefillResult.nextState.nextQuestion?.id ?? null,
            nextConfiguredQuestionLabel: prefillResult.nextState.nextQuestion?.label ?? null,
            structuredPrefillAppliedCount: prefillResult.applied.length,
          },
        });
      }

      if (salesMemory.leadCaptured) {
        const emailCorr = detectLeadEmailCorrection(lastUserText, true);
        if (emailCorr.detected && emailCorr.email && isValidEmail(emailCorr.email)) {
          detectedLeadEmailCorrection = true;
          try {
            const upd = await updateChatLeadEmailForConversation({
              conversationId: sessionId!,
              chatbotId: widgetId!,
              newEmail: emailCorr.email,
            });
            if (upd.ok) {
              emailCorrectionApplied = true;
              salesMemory = mergeSalesMemory(salesMemory, { leadCaptureEmail: emailCorr.email }) as RouteSalesMemory;
              presetAssistantReply = formatLeadEmailCorrectionReply(replyLang, emailCorr.email);
              finalAssistantResponseSource = "lead_email_correction";
            } else {
              presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
              finalAssistantResponseSource = "lead_email_correction_failed";
            }
          } catch (error) {
            console.error("Lead email correction update failed:", error);
            presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
            finalAssistantResponseSource = "lead_email_correction_failed";
          }
        }
      }
    }
  } catch (error) {
    console.error("Database Persistence Error:", error);
  }

  const activeLeadQs = getActiveLeadQuestions(salesOutcomeConfig) as LeadQuestionLike[];
  const gateActive = leadQuestionEmailGateActive(salesOutcomeConfig, activeLeadQs);
  const configuredQuestionState = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory);
  const configuredQuestionsComplete = !configuredQuestionState.nextQuestion;
  const canCaptureLeadEmail = !gateActive || configuredQuestionsComplete;

  const userEmailCandidate = extractContactInfo(lastUserText).email;
  const userPhoneCandidate = extractPhoneFromText(lastUserText);
  hasContactInfoInCurrentUserMessage =
    (Boolean(userEmailCandidate) && isValidEmail(String(userEmailCandidate))) ||
    (Boolean(userPhoneCandidate) && isValidPhone(String(userPhoneCandidate)));

  const redactDebugText = (value: string): string => String(value || "").slice(0, 260);

  const debugLeadState = (extra?: Record<string, unknown>) => {
    return {
      lastUserText: redactDebugText(lastUserText),
      previousAssistantText: redactDebugText(previousAssistantText),
      userTurnCount,
      substantiveUserTurnCount,
      currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
      leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
      leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
      leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
      leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
      leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
      awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
      outcomeAskedAtTurn: salesMemory.outcomeAskedAtTurn ?? null,
      outcomeAcceptedAtTurn: salesMemory.outcomeAcceptedAtTurn ?? null,
      outcomeDeclinedAtTurn: salesMemory.outcomeDeclinedAtTurn ?? null,
      chosenBranch: chosenOrchestrationBranch,
      reason: chosenOrchestrationReason,
      responseSource: finalAssistantResponseSource,
      ...extra,
    };
  };

  let context = "";
  let selectedKnowledgeSources: Array<{
    id: string;
    name: string;
    declared_type?: string | null;
    source_url: string | null;
    content: string | null;
  }> = [];

  if (knowledge_source_ids?.length > 0) {
    try {
      selectedKnowledgeSources = await db
        .select({
          id: knowledge_source.id,
          name: knowledge_source.name,
          declared_type: knowledge_source.type,
          source_url: knowledge_source.source_url,
          content: knowledge_source.content,
        })
        .from(knowledge_source)
        .where(and(inArray(knowledge_source.id, knowledge_source_ids), eq(knowledge_source.organization_id, activeOrganizationId!)));
    } catch (error) {
      console.error("RAG Retrieval Error:", error);
    }
  }

  const tokenCount = countConversationTokens(messages);
  if (tokenCount > 6000) {
    const recentMessages = messages.slice(-10);
    const olderMessages = messages.slice(0, -10);
    if (olderMessages.length > 0) {
      const summary = await summarizeConversation(olderMessages);
      context = `PREVIOUS CONVERSATION SUMMARY:\n${summary}\n\n${context}`;
      messages = recentMessages;
    }
  }

  previousAssistantText =
    Array.isArray(messages) && messages.length >= 2 && messages[messages.length - 2]?.role === "assistant"
      ? String(messages[messages.length - 2]?.content ?? "").trim()
      : "";

  const recentUserMessages = extractRecentUserMessages(messages, 6);
  const ragResult = buildRagContext({
    sources: selectedKnowledgeSources.map((s) => ({
      id: s.id,
      name: s.name,
      content: s.content,
      source_url: s.source_url,
      declared_type: s.declared_type || null,
    })),
    userMessage: lastUserText,
    recentUserContext: recentUserMessages.join(" | "),
    salesMemory,
    outcomeMode: salesOutcomeConfig.mode,
    maxChunks: 10,
  });

  if (ragResult.context && context) context = `${context}\n\n${ragResult.context}`;
  else if (ragResult.context) context = ragResult.context;

  const outcomeContext = await loadChatbotOutcomeContext({
    salesConfig: salesOutcomeConfig,
    knowledgeSourceIds: Array.isArray(knowledge_source_ids) ? knowledge_source_ids : [],
    organizationId: activeOrganizationId,
    outcomeSourceOwnerEmail,
    preloadedSources: selectedKnowledgeSources,
    fallbackCtaUrl: organizationWebsiteUrl,
  });

  const internalEmails = collectInternalLeadEmails(salesOutcomeConfig);
  const contactInfo = filterPublicContactInfo(extractContactInfo(context), internalEmails);
  context = redactInternalEmailsFromText(context, internalEmails);

  const salesProfile = extractSalesProfileFromContext(context);
  const productType = salesProfile.productType || inferProductTypeFromText(context);
  const turnIntent = detectTurnIntent(lastUserText);
  const socialWellbeingTurn =
    previousAssistantAskedWellbeing(previousAssistantText) &&
    isPureSocialWellbeingReply(lastUserText) &&
    !hasRealBusinessSignal(lastUserText, turnIntent as ChatTurnIntent);

  const postLeadWrapUpMode = Boolean(salesMemory.leadCaptured) || leadCapturedThisTurn || emailCorrectionApplied;
  if (
    lastMessage?.role === "user" &&
    postLeadWrapUpMode &&
    !presetAssistantReply &&
    isPostLeadPoliteDecline(lastUserText) &&
    !isPostLeadSubstantiveNewTopic(lastUserText)
  ) {
    presetAssistantReply = choosePostLeadPoliteClosingReply(replyLang, sessionId!);
    finalAssistantResponseSource = "post_lead_wrap_up";
  }

  userTurnCount = Array.isArray(messages) ? messages.filter((m) => m.role === "user").length : 0;
  substantiveUserTurnCount = countSubstantiveUserTurns(messages);
  const explicitLeadInterest = userShowsExplicitLeadFlowInterest(lastUserText);
  const meaningfulLeadInterest =
    !isNeutralAcknowledgmentOnly(lastUserText) && userShowsMeaningfulLeadInterest(lastUserText);
  const explicitContactOrDemo = explicitContactOrDemoRequest(lastUserText);
  const userCorrectionActive = userExpressesFactualCorrection(lastUserText);
  const confusionRecoveryActive = userExpressesConfusionOrMetaComplaint(lastUserText);
  const greetingModeActive =
    !confusionRecoveryActive &&
    !userCorrectionActive &&
    isGreetingOnlyMessage(lastUserText) &&
    !explicitLeadInterest &&
    !explicitContactOrDemo;
  const pureInfoModeActive =
    !confusionRecoveryActive &&
    !userCorrectionActive &&
    !greetingModeActive &&
    isPureInfoIntent(turnIntent as ChatTurnIntent, lastUserText) &&
    !explicitContactOrDemo &&
    !explicitLeadInterest;
  const noiseUserMessage = isNoiseOnlyMessage(lastUserText);
  const directAnswerFirstNeeded =
    lastMessage?.role === "user" &&
    !salesMemory.leadCaptured &&
    !Boolean(salesMemory.awaitingLeadContactCapture) &&
    !noiseUserMessage &&
    !greetingModeActive &&
    !userCorrectionActive &&
    !confusionRecoveryActive &&
    !explicitLeadInterest &&
    !explicitContactOrDemo &&
    userMessageLooksLikeGenuineQuestionOrObjection(lastUserText) &&
    String(context || "").trim().length > 0;
  const directAnswerFirstActive = directAnswerFirstNeeded && !storedValidConfiguredAnswerThisTurn;

  if (directAnswerFirstActive) {
    outcomeDebug({
      hypothesisId: "H_DIRECT_ANSWER",
      location: "app/api/chat/public/route.ts:direct-answer-first",
      message: "direct-answer-first activated",
      data: debugLeadState({ branch: "direct_answer_first" }),
    });
  }

  const { focus: inferredDiscoveryFocus, known: discoveryKnown } = inferDiscoveryFocus({
    messages,
    lastUserText,
    productType,
    turnIntent,
  });
  const acceptedPreviousOutcomeOffer = userAcceptedPreviousOutcomeOffer(lastUserText, previousAssistantText);
  const declinedPreviousOutcomeOffer =
    previousAssistantWasOutcomeLike(previousAssistantText) && isSoftOutcomeDecline(lastUserText);
  const hasRealBusinessSignalNow = hasRealBusinessSignal(lastUserText, turnIntent as ChatTurnIntent);
  const userDescribesProblemStateNow = userDescribesProblemState(lastUserText);

  const outcomeReadiness = evaluateOutcomeReadiness({
    lastUserText,
    turnIntent: turnIntent as ChatTurnIntent,
    greetingModeActive,
    pureInfoModeActive,
    userCorrectionActive,
    confusionRecoveryActive,
    noiseUserMessage,
    explicitLeadInterest,
    explicitContactOrDemo,
    meaningfulLeadInterest,
    socialWellbeingTurn,
  });

  const shouldOfferOutcomeAfterOpeningNow = shouldAskOutcomeAfterOpening({
    productType,
    turnIntent: turnIntent as ChatTurnIntent,
    userTurnCount,
    substantiveUserTurnCount,
    known: discoveryKnown,
    lastUserText,
    greetingModeActive,
    pureInfoModeActive,
    explicitContactOrDemo,
    explicitLeadInterest,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    socialWellbeingTurn,
  });
  const smartOutcomeDecision = evaluateSmartOutcomeStep({
    greetingModeActive,
    pureInfoModeActive,
    socialWellbeingTurn,
    userCorrectionActive,
    confusionRecoveryActive,
    explicitLeadInterest,
    explicitContactOrDemo,
    meaningfulLeadInterest,
    substantiveUserTurnCount,
    userTurnCount,
    hasRealBusinessSignal: hasRealBusinessSignalNow,
    userDescribesProblemState: userDescribesProblemStateNow,
    shouldAskOutcomeAfterOpening: shouldOfferOutcomeAfterOpeningNow,
    discoveryEngaged: Boolean(salesMemory.discoveryEngaged),
    leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
    currentLeadQuestionId: Boolean(salesMemory.currentLeadQuestionId),
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
    outcomeAskedAtTurn: salesMemory.outcomeAskedAtTurn,
    outcomeAcceptedAtTurn: salesMemory.outcomeAcceptedAtTurn,
    outcomeDeclinedAtTurn: salesMemory.outcomeDeclinedAtTurn,
    directAnswerFirstActive,
    leadCaptured: Boolean(salesMemory.leadCaptured),
  });
  const shouldOfferOutcomeNow = smartOutcomeDecision.allow;

  const businessProgressSignal =
    outcomeReadiness.ready &&
    !socialWellbeingTurn &&
    (substantiveUserTurnCount >= 2 || Boolean(salesMemory.discoveryEngaged) || shouldOfferOutcomeAfterOpeningNow);

  const shouldUnlockLeadFlow =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !directAnswerFirstActive &&
    !socialWellbeingTurn &&
    (outcomeReadiness.ready || acceptedPreviousOutcomeOffer) &&
    (
      explicitLeadInterest ||
      meaningfulLeadInterest ||
      explicitContactOrDemo ||
      acceptedPreviousOutcomeOffer ||
      shouldOfferOutcomeNow ||
      businessProgressSignal
    );

  if (lastMessage?.role === "user") {
    if (userCorrectionActive || confusionRecoveryActive) {
      salesMemory = mergeSalesMemory(salesMemory, {
        leadQuestionFlowUnlocked: false,
        currentLeadQuestionId: undefined,
      }) as RouteSalesMemory;
    } else if (shouldUnlockLeadFlow) {
      salesMemory = mergeSalesMemory(salesMemory, {
        leadQuestionFlowUnlocked: true,
        leadQuestionFlowPaused: false,
      }) as RouteSalesMemory;
      outcomeDebug({
        hypothesisId: "H_FLOW_UNLOCK",
        location: "app/api/chat/public/route.ts:lead-flow-unlock",
        message: "[OUTCOME_TIMING_DEBUG] configured flow unlocked",
        data: debugLeadState({ branch: "lead_flow_unlocked" }),
      });
    }

    if (acceptedPreviousOutcomeOffer) {
      salesMemory = {
        ...salesMemory,
        outcomeAcceptedAtTurn: userTurnCount,
      } as RouteSalesMemory;
    } else if (declinedPreviousOutcomeOffer) {
      salesMemory = {
        ...salesMemory,
        outcomeDeclinedAtTurn: userTurnCount,
      } as RouteSalesMemory;
    }

    if (
      !userCorrectionActive &&
      !confusionRecoveryActive &&
      !greetingModeActive &&
      !socialWellbeingTurn &&
      !noiseUserMessage &&
      lastUserText.trim().length >= 12
    ) {
      salesMemory = mergeSalesMemory(salesMemory, {
        discoveryEngaged: true,
        concreteFitDepth: Math.min(20, (salesMemory.concreteFitDepth ?? 0) + 1),
      }) as RouteSalesMemory;
    }

    try {
      await updateConversationSalesMemory({ conversationId: sessionId!, memory: salesMemory });
    } catch (error) {
      console.error("Sales memory update failed:", error);
    }
  }

  outcomeDebug({
    hypothesisId: "H_TIMING",
    location: "app/api/chat/public/route.ts:lead-state",
    message: "[OUTCOME_TIMING_DEBUG] lead state after unlock evaluation",
    data: {
      userTurnCount,
      substantiveUserTurnCount,
      shouldOfferOutcomeAfterOpeningNow,
      shouldOfferOutcomeNow,
      businessProgressSignal,
      outcomeReadinessReady: outcomeReadiness.ready,
      outcomeReadinessReason: outcomeReadiness.reason,
      leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
      leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
      leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
      currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
      awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
      outcomeAskedAtTurn: salesMemory.outcomeAskedAtTurn ?? null,
      outcomeAcceptedAtTurn: salesMemory.outcomeAcceptedAtTurn ?? null,
      outcomeDeclinedAtTurn: salesMemory.outcomeDeclinedAtTurn ?? null,
      shouldUnlockLeadFlow,
    },
  });

  outcomeDebug({
    hypothesisId: "H_TIMING",
    location: "app/api/chat/public/route.ts:timing-gates",
    message: `outcome ${smartOutcomeDecision.allow ? "allowed" : "blocked"}`,
    data: {
      socialWellbeingTurn,
      hasRealBusinessSignal: hasRealBusinessSignalNow,
      explicitLeadInterest,
      meaningfulLeadInterest,
      explicitContactOrDemo,
      acceptedPreviousOutcome: acceptedPreviousOutcomeOffer,
      declinedPreviousOutcome: declinedPreviousOutcomeOffer,
      reason: smartOutcomeDecision.reason,
      branch: smartOutcomeDecision.allow ? "smart_outcome_allowed" : "smart_outcome_blocked",
    },
  });

  // EARLY LEAD CAPTURE PERSIST — never let model override this path.
  if (
    lastMessage?.role === "user" &&
    salesOutcomeConfig.enabled &&
    salesOutcomeConfig.mode === "lead" &&
    !salesMemory.leadCaptured &&
    (canCaptureLeadEmail || Boolean(salesMemory.awaitingLeadContactCapture) || previousAssistantAskedContactCapture(previousAssistantText))
  ) {
    const captureEmail = userEmailCandidate && isValidEmail(userEmailCandidate) ? userEmailCandidate : null;
    const capturePhone = !captureEmail && userPhoneCandidate && isValidPhone(userPhoneCandidate) ? userPhoneCandidate : null;
    const contactToCapture = captureEmail || (capturePhone ? `${capturePhone.replace(/[\s\-().]/g, "")}@phone.lead` : null);

    if (contactToCapture) {
      chosenOrchestrationBranch = "terminal_lead_capture";
      chosenOrchestrationReason = "valid_contact_detected";
    }

    outcomeDebug({
      hypothesisId: "H_CONTACT_CAPTURE",
      location: "app/api/chat/public/route.ts:contact-detected",
      message: "valid contact detected",
      data: debugLeadState({
        branch: "contact_detect_check",
        captureEmailDetected: Boolean(captureEmail),
        capturePhoneDetected: Boolean(capturePhone),
        contactToCaptureDetected: Boolean(contactToCapture),
      }),
    });

    if (contactToCapture) {
      leadPersistAttemptedThisTurn = true;
      outcomeDebug({
        hypothesisId: "H_CONTACT_CAPTURE",
        location: "app/api/chat/public/route.ts:before-persist",
        message: "before persistChatLead",
        data: debugLeadState({
          branch: "before_persist_chat_lead",
          contactKind: captureEmail ? "email" : capturePhone ? "phone" : "none",
        }),
      });
      try {
        const leadAnswersJson = buildLeadAnswersJsonForStorage({
          activeQs: activeLeadQs,
          answers: salesMemory.leadQuestionAnswers,
        });

        const leadResult = await persistChatLead({
          conversationId: sessionId!,
          chatbotId: widgetId!,
          email: contactToCapture,
          name: null,
          note: capturePhone ? `📞 ${capturePhone}\n${lastUserText.slice(0, 1900)}` : lastUserText.slice(0, 2000),
          ctaLabel: salesOutcomeConfig.callToActionLabel || null,
          ctaUrl: salesOutcomeConfig.callToActionUrl || null,
          ctaType: "lead",
          salesOutcomeMode: salesOutcomeConfig.mode,
          chatbotName: null,
          leadAnswersJson,
          leadMagnetSnapshot: salesOutcomeConfig.leadMagnet || null,
        });

        outcomeDebug({
          hypothesisId: "H_CONTACT_CAPTURE",
          location: "app/api/chat/public/route.ts:after-persist",
          message: "after persistChatLead",
          data: debugLeadState({
            branch: "after_persist_chat_lead",
            persistOk: Boolean(leadResult.ok),
            persistDuplicate: leadResult.ok ? Boolean(leadResult.duplicate) : false,
            deliveryStatus: leadResult.ok ? leadResult.delivery_status ?? null : null,
          }),
        });

        if (leadResult.ok) {
          const kbHint = extractKbDeliveryHint(context);
          const nextStep = buildLeadCompletionReply({
            replyLang,
            leadFollowupMethod: salesOutcomeConfig.leadFollowupMethod,
            leadFollowupCopy: salesOutcomeConfig.leadFollowupCopy,
            kbGroundedNextStep: kbHint || null,
            hasBookingCta:
              salesOutcomeConfig.leadFollowupMethod === "booking_link" && Boolean(salesOutcomeConfig.callToActionUrl?.trim()),
            ctaUrl: salesOutcomeConfig.callToActionUrl || null,
          });

          salesMemory = mergeSalesMemory(salesMemory, {
            leadCaptured: true,
            leadCaptureEmail: captureEmail || capturePhone || contactToCapture,
            requestedLeadType: salesOutcomeConfig.leadMagnet,
            requestedOffer: salesOutcomeConfig.leadMagnet,
            nextStepPromised: nextStep,
            currentLeadQuestionId: undefined,
            leadQuestionFlowCompleted: true,
            awaitingLeadContactCapture: false,
          }) as RouteSalesMemory;

          let finalReply = nextStep;
          if (leadResult.duplicate) {
            leadDuplicateThisTurn = true;
            finalReply = leadDuplicateAssistantReply(replyLang);
          } else if (leadResult.delivery_status === "failed") {
            leadCapturedThisTurn = true;
            finalReply = leadDeliveryWarningMessage(replyLang);
          } else {
            leadCapturedThisTurn = true;
          }
          finalAssistantResponseSource = "terminal_lead_capture";

          await db.insert(messagesTable).values({
            conversation_id: sessionId!,
            role: "assistant",
            content: finalReply,
          });

          try {
            await updateConversationSalesMemory({ conversationId: sessionId!, memory: salesMemory });
          } catch (error) {
            console.error("Sales memory update (post-persist) failed:", error);
          }

          if (activeOrganizationId && usagePlan) {
            try {
              await incrementOrganizationMessageUsage({
                organizationId: activeOrganizationId,
                userCount: 1,
                assistantCount: 1,
              });
            } catch (error) {
              console.error("Failed to increment organization usage:", error);
            }
          }

          let cta: ChatResponse["cta"] | undefined;
          if (
            outcomeContext.mode === "lead" &&
            outcomeContext.leadFollowupMethod === "booking_link" &&
            outcomeContext.callToActionUrl
          ) {
            cta = {
              type: "booking",
              label: outcomeContext.callToActionLabel || "Varaa aika",
              url: outcomeContext.callToActionUrl,
              variant: "primary",
            };
          }

          if (cta && activeOrganizationId) {
            try {
              await insertCtaEvent({
                organizationId: activeOrganizationId,
                chatbotId: widgetId!,
                conversationId: sessionId!,
                ctaType: cta.type,
                ctaVariant: cta.variant,
                ctaLabel: cta.label,
                ctaUrl: cta.url,
                sourceMode: outcomeContext.mode,
                eventType: "shown",
              });
            } catch {
              // keep resilient
            }
          }

          const payload: ChatResponse = {
            response: finalReply,
            conversation_id: sessionId!,
            chatbot_id: widgetId!,
            ...(leadCapturedThisTurn || leadDuplicateThisTurn ? { lead_saved: true } : {}),
            ...(leadDuplicateThisTurn ? { lead_duplicate: true } : {}),
            ...(leadCapturedThisTurn || leadDuplicateThisTurn
              ? {
                  lead_status_line: leadDuplicateThisTurn ? leadDuplicateStatusLine(replyLang) : leadSavedStatusLine(replyLang),
                  reply_lang: replyLang,
                }
              : {}),
            ...(cta ? { cta } : {}),
            ...(isDev
              ? {
                  cta_debug: {
                    mode: outcomeContext.mode,
                    enabled: salesOutcomeConfig.enabled,
                    turnIntent,
                    ctaCreated: Boolean(cta),
                    ctaUrl: cta?.url ?? null,
                  },
                }
              : {}),
          };

          outcomeDebug({
            hypothesisId: "H_CONTACT_CAPTURE",
            location: "app/api/chat/public/route.ts:post-persist-return",
            message: "final terminal reply selected",
            data: debugLeadState({
              branch: "terminal_post_persist_response",
              leadSaved: leadCapturedThisTurn || leadDuplicateThisTurn,
              replyPreview: redactDebugText(finalReply),
            }),
          });

          return NextResponse.json(payload);
        }

        leadPersistFailedThisTurn = true;
        salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: false }) as RouteSalesMemory;
        presetAssistantReply = leadPersistFailedAssistantReply(replyLang);
        finalAssistantResponseSource = "lead_persist_failed";
        outcomeDebug({
          hypothesisId: "H_CONTACT_CAPTURE",
          location: "app/api/chat/public/route.ts:persist-non-ok",
          message: "[OUTCOME_TIMING_DEBUG] persistChatLead returned non-ok",
          data: debugLeadState({ branch: "persist_non_ok" }),
        });
      } catch (error) {
        console.error("Lead persist flow failed:", error);
        leadPersistFailedThisTurn = true;
        salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: false }) as RouteSalesMemory;
        presetAssistantReply = leadPersistFailedAssistantReply(replyLang);
        finalAssistantResponseSource = "lead_persist_failed";
        outcomeDebug({
          hypothesisId: "H_CONTACT_CAPTURE",
          location: "app/api/chat/public/route.ts:persist-error",
          message: "[OUTCOME_TIMING_DEBUG] persistChatLead threw",
          data: debugLeadState({ branch: "persist_exception" }),
        });
      }
    }
  }

  if (
    lastMessage?.role === "user" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    configuredQuestionsComplete &&
    !hasContactInfoInCurrentUserMessage &&
    !userCorrectionActive &&
    !confusionRecoveryActive &&
    !presetAssistantReply &&
    !leadPersistAttemptedThisTurn
  ) {
    mustAskContactCaptureNow = true;
    salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: true }) as RouteSalesMemory;
    outcomeDebug({
      hypothesisId: "H_CONTACT_CAPTURE",
      location: "app/api/chat/public/route.ts:contact-capture-request",
      message: "contact capture requested",
      data: debugLeadState({ branch: "must_ask_contact_capture_now" }),
    });
  }

  const hasPriorAssistantReply = Array.isArray(messages)
    ? messages.some((m, i) => i < messages.length - 1 && m.role === "assistant")
    : false;
  const configuredFlowInProgress =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !Boolean(salesMemory.leadQuestionFlowPaused) &&
    (mustAskContactCaptureNow ||
      Boolean(salesMemory.currentLeadQuestionId) ||
      Boolean(salesMemory.leadQuestionFlowUnlocked) ||
      Boolean(salesMemory.awaitingLeadContactCapture) ||
      acceptedPreviousOutcomeOffer ||
      storedValidConfiguredAnswerThisTurn ||
      (Array.isArray(salesMemory.leadQuestionsAsked) && salesMemory.leadQuestionsAsked.length > 0) ||
      Object.keys(salesMemory.leadQuestionAnswers || {}).length > 0);
  const turnOrchestrationBranch = chooseTurnOrchestrationBranch({
    terminalLeadCaptureEligible: false,
    directAnswerFirstActive,
    configuredFlowActive: configuredFlowInProgress,
    smartOutcomeAllowed: shouldOfferOutcomeNow,
  });
  chosenOrchestrationBranch = turnOrchestrationBranch;
  chosenOrchestrationReason =
    turnOrchestrationBranch === "direct_answer_first"
      ? "direct_answer_first"
      : turnOrchestrationBranch === "configured_flow"
      ? "configured_flow_active"
      : turnOrchestrationBranch === "smart_outcome"
      ? smartOutcomeDecision.reason
      : "discovery_fallback";
  if (configuredFlowInProgress) {
    outcomeDebug({
      hypothesisId: "H_CONFIGURED_FLOW",
      location: "app/api/chat/public/route.ts:configured-flow-active",
      message: "configured flow active",
      data: debugLeadState({ branch: "configured_flow_active" }),
    });
  }
  const forceBusinessNarrowingAfterSocial = socialWellbeingTurn && !hasContactInfoInCurrentUserMessage && !explicitContactOrDemoRequest(lastUserText);
  const forceBusinessNarrowingAfterOutcomeInvalid =
    !salesMemory.leadCaptured &&
    previousAssistantWasOutcomeLike(previousAssistantText) &&
    !acceptedPreviousOutcomeOffer &&
    isClarificationOrInterruption(lastUserText) &&
    !hasContactInfoInCurrentUserMessage;
  const deterministicNeedAfterLocation =
    !salesMemory.leadCaptured &&
    !presetAssistantReply &&
    !configuredFlowInProgress &&
    previousAssistantAskedLocationQuestion(previousAssistantText) &&
    hasLocationSignal(lastUserText) &&
    !explicitContactOrDemoRequest(lastUserText) &&
    !explicitLeadInterest &&
    !meaningfulLeadInterest;
  outcomeDebug({
    hypothesisId: "H_DISCOVERY_FALLBACK",
    location: "app/api/chat/public/route.ts:need-after-location-gate",
    message: "[OUTCOME_TIMING_DEBUG] deterministic need-after-location gate",
    data: debugLeadState({
      branch: "need_after_location_gate",
      deterministicNeedAfterLocation,
      configuredFlowInProgress,
      previousAssistantAskedLocation: previousAssistantAskedLocationQuestion(previousAssistantText),
      hasLocationSignalNow: hasLocationSignal(lastUserText),
    }),
  });

  if (!presetAssistantReply && greetingModeActive && !salesMemory.leadCaptured && turnOrchestrationBranch === "discovery") {
    presetAssistantReply = buildDeterministicGreetingReply(replyLang);
    finalAssistantResponseSource = "greeting_preset";
  }

  if (!presetAssistantReply && deterministicNeedAfterLocation && turnOrchestrationBranch === "discovery") {
    presetAssistantReply = buildDeterministicNeedAfterLocationReply(replyLang);
    finalAssistantResponseSource = "need_after_location";
  }

  if (!presetAssistantReply && forceBusinessNarrowingAfterSocial && turnOrchestrationBranch === "discovery") {
    presetAssistantReply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      lastUserText,
      previousAssistantText,
      socialAck: true,
    });
    finalAssistantResponseSource = "social_business_narrowing";
  }

  if (
    !presetAssistantReply &&
    turnOrchestrationBranch === "discovery" &&
    (forceBusinessNarrowingAfterOutcomeInvalid ||
      shouldContinueSellingAfterOutcomeDecline({
        lastUserText,
        previousAssistantText,
        postLeadWrapUpMode,
        userCorrectionActive,
        confusionRecoveryActive,
        greetingModeActive,
        pureInfoModeActive,
        leadCaptured: Boolean(salesMemory.leadCaptured),
      }))
  ) {
    presetAssistantReply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      lastUserText,
      previousAssistantText,
    });
    finalAssistantResponseSource = "business_narrowing";
  }

  if (
    !presetAssistantReply &&
    turnOrchestrationBranch === "configured_flow" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured
  ) {
    const nextConfiguredState = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory);
    const nextConfiguredQuestion = nextConfiguredState.nextQuestion;
    for (const skippedQuestion of nextConfiguredState.skippedAnswered) {
      outcomeDebug({
        hypothesisId: "H_NEXT_CONFIGURED",
        location: "app/api/chat/public/route.ts:configured-question-skipped",
        message: "configured question skipped because already answered",
        data: debugLeadState({
          branch: "configured_question_skipped",
          skippedQuestionId: skippedQuestion.id,
          skippedQuestionLabel: skippedQuestion.label,
          skippedAnswer: skippedQuestion.answer,
        }),
      });
    }
    const noConfiguredAnswersYet = Object.keys(salesMemory.leadQuestionAnswers || {}).length === 0;
    const shouldStartConfiguredFlowNow =
      noConfiguredAnswersYet &&
      !Boolean(salesMemory.currentLeadQuestionId) &&
      !Boolean(salesMemory.leadQuestionFlowPaused) &&
      !mustAskContactCaptureNow &&
      !greetingModeActive &&
      !noiseUserMessage &&
      !userCorrectionActive &&
      !confusionRecoveryActive &&
      !hasContactInfoInCurrentUserMessage &&
      !directAnswerFirstActive &&
      (acceptedPreviousOutcomeOffer ||
        explicitLeadInterest ||
        meaningfulLeadInterest ||
        explicitContactOrDemo ||
        Boolean(salesMemory.leadQuestionFlowUnlocked) ||
        shouldOfferOutcomeNow);
    const deterministicQuestionAllowed =
      (shouldStartConfiguredFlowNow ||
        Boolean(salesMemory.currentLeadQuestionId) ||
        Boolean(salesMemory.leadQuestionFlowUnlocked) ||
        acceptedPreviousOutcomeOffer ||
        storedValidConfiguredAnswerThisTurn) &&
      !Boolean(salesMemory.leadQuestionFlowPaused) &&
      !mustAskContactCaptureNow &&
      !userCorrectionActive &&
      !confusionRecoveryActive &&
      !hasContactInfoInCurrentUserMessage &&
      !directAnswerFirstActive;

    outcomeDebug({
      hypothesisId: "H_NEXT_CONFIGURED",
      location: "app/api/chat/public/route.ts:next-configured-decision",
      message: "next configured question selected",
      data: debugLeadState({
        branch: "deterministic_configured_decision",
        nextConfiguredQuestionId: nextConfiguredQuestion?.id ?? null,
        nextConfiguredQuestionLabel: nextConfiguredQuestion?.label ?? null,
        shouldStartConfiguredFlowNow,
        deterministicQuestionAllowed,
      }),
    });

    if (deterministicQuestionAllowed && nextConfiguredQuestion) {
      presetAssistantReply = buildDeterministicConfiguredLeadQuestionReply(replyLang, nextConfiguredQuestion.label);
      askedConfiguredQuestionIdThisTurn = nextConfiguredQuestion.id;
      finalAssistantResponseSource = "configured_question";
      outcomeDebug({
        hypothesisId: "H_NEXT_CONFIGURED",
        location: "app/api/chat/public/route.ts:next-configured-selected",
        message: "next configured question selected",
        data: debugLeadState({
          branch: "configured_question_selected",
          nextConfiguredQuestionId: nextConfiguredQuestion.id,
          nextConfiguredQuestionLabel: nextConfiguredQuestion.label,
        }),
      });
    } else if (mustAskContactCaptureNow) {
      presetAssistantReply = buildDeterministicLeadContactCaptureReply(replyLang);
      deterministicContactCaptureChosen = true;
      finalAssistantResponseSource = "contact_capture_prompt";
      salesMemory = mergeSalesMemory(salesMemory, {
        awaitingLeadContactCapture: true,
        currentLeadQuestionId: undefined,
      }) as RouteSalesMemory;
      outcomeDebug({
        hypothesisId: "H_CONTACT_CAPTURE",
        location: "app/api/chat/public/route.ts:contact-capture-deterministic",
        message: "[OUTCOME_TIMING_DEBUG] deterministic contact capture reply chosen",
        data: debugLeadState({ branch: "deterministic_contact_capture" }),
      });
    } else {
      outcomeDebug({
        hypothesisId: "H_NEXT_CONFIGURED",
        location: "app/api/chat/public/route.ts:next-configured-blocked",
        message: "[OUTCOME_TIMING_DEBUG] configured question blocked or skipped",
        data: debugLeadState({
          branch: "configured_question_blocked",
          nextConfiguredQuestionId: nextConfiguredQuestion?.id ?? null,
          nextConfiguredQuestionLabel: nextConfiguredQuestion?.label ?? null,
        }),
      });
    }
  }

  const discoveryFocus = applyDiscoveryGuardWithMemory({
    initialFocus: inferDiscoveryFocus({ messages, lastUserText, productType, turnIntent }).focus,
    memory: salesMemory,
  });

  let reply = String(presetAssistantReply || "").trim();
  let rewriteUsedForTurn = false;

  if (!reply) {
    const mustAskFollowUp =
      !salesMemory.leadCaptured &&
      !leadPersistAttemptedThisTurn &&
      turnOrchestrationBranch !== "direct_answer_first";
    const configuredLeadQuestionGuard =
      turnOrchestrationBranch !== "direct_answer_first" &&
      gateActive &&
      !salesMemory.leadCaptured &&
      (
        Boolean(salesMemory.currentLeadQuestionId) ||
        Boolean(salesMemory.leadQuestionFlowUnlocked) ||
        configuredQuestionsComplete ||
        mustAskContactCaptureNow
      )
        ? buildConfiguredLeadQuestionGuard({
            gateActive,
            activeLeadQs,
            memory: salesMemory,
            replyLang,
          })
        : "";

    reply = await buildModelReply({
      messages,
      lastUserText,
      context,
      replyLang,
      turnIntent,
      discoveryFocus,
      salesOutcomeMode: salesOutcomeConfig.mode,
      socialWellbeingTurn,
      forbidOutcome:
        turnOrchestrationBranch !== "smart_outcome" ||
        socialWellbeingTurn ||
        mustAskContactCaptureNow ||
        directAnswerFirstActive,
      forbidBookingLanguage: salesOutcomeConfig.mode === "lead" && !salesMemory.leadCaptured,
      mustAskFollowUp,
      configuredLeadQuestionGuard,
      postLeadWrapUpMode,
      leadCaptured: Boolean(salesMemory.leadCaptured),
    });
    finalAssistantResponseSource = "model_reply";

    if (!reply) {
      reply = hardcodedFallback(replyLang, "no_reply");
      finalAssistantResponseSource = "hardcoded_fallback";
    }

    const risk = detectUngroundedRiskClaims(reply, context);
    const num = detectUnsupportedNumbers(reply, context, lastUserText);
    const needsQuestion =
      !salesMemory.leadCaptured &&
      !leadPersistAttemptedThisTurn &&
      turnOrchestrationBranch !== "direct_answer_first";
    const needsRewrite =
      risk.blocked ||
      num.blocked ||
      sentenceCount(reply) > 2 ||
      reply.length > 320 ||
      (needsQuestion && !endsWithQuestion(reply)) ||
      (salesOutcomeConfig.mode === "lead" && !salesMemory.leadCaptured && hasLeadBookingHallucination(reply)) ||
      replyUsesBadPainAcknowledgment(reply) ||
      /\b(Tarjoamme|Autamme mielellämme|Great question|I'd be happy to help|Voinko auttaa muulla tavalla)\b/i.test(reply);

    if (needsRewrite) {
      rewriteUsedForTurn = true;
      reply = await rewriteToPerfectTwoSentences({
        replyLang,
        draft: reply,
        mustEndWithQuestion: needsQuestion,
        noQuestionAllowed: !needsQuestion,
      });
    }
  }

  reply = truncateToTwoSentences(reply);

  if (
    !askedConfiguredQuestionIdThisTurn &&
    turnOrchestrationBranch === "configured_flow" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured
  ) {
    const unresolvedConfiguredQuestion = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory).nextQuestion;
    const askedByReply =
      unresolvedConfiguredQuestion && String(unresolvedConfiguredQuestion.label || "").trim()
        ? (() => {
            const label = String(unresolvedConfiguredQuestion.label || "").trim();
            const labelNorm = normalize(label);
            const replyNorm = normalize(reply);
            const labelLoose = normalizeCompact(label);
            const replyLoose = normalizeCompact(reply);
            return (
              reply.includes(label) ||
              (labelNorm.length > 0 && replyNorm.includes(labelNorm)) ||
              (labelLoose.length > 0 && replyLoose.includes(labelLoose))
            );
          })()
        : false;

    if (askedByReply) {
      askedConfiguredQuestionIdThisTurn = unresolvedConfiguredQuestion!.id;
      outcomeDebug({
        hypothesisId: "H_ASKED_TRACKING",
        location: "app/api/chat/public/route.ts:asked-configured-detected",
        message: "[OUTCOME_TIMING_DEBUG] askedConfiguredQuestionId detected from assistant reply",
        data: debugLeadState({
          branch: "asked_configured_detected",
          nextConfiguredQuestionId: unresolvedConfiguredQuestion!.id,
          nextConfiguredQuestionLabel: unresolvedConfiguredQuestion!.label,
        }),
      });
    }
  }

  const nextConfiguredQuestionAfterReply = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory).nextQuestion;
  const shouldOverrideWithExactConfiguredQuestion =
    turnOrchestrationBranch === "configured_flow" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn &&
    !mustAskContactCaptureNow &&
    !deterministicContactCaptureChosen &&
    !askedConfiguredQuestionIdThisTurn &&
    !hasContactInfoInCurrentUserMessage &&
    !userCorrectionActive &&
    !confusionRecoveryActive &&
    !Boolean(salesMemory.leadQuestionFlowPaused) &&
    Boolean(nextConfiguredQuestionAfterReply) &&
    !directAnswerFirstActive &&
    (Boolean(salesMemory.currentLeadQuestionId) ||
      Boolean(salesMemory.leadQuestionFlowUnlocked) ||
      acceptedPreviousOutcomeOffer ||
      storedValidConfiguredAnswerThisTurn);

  if (shouldOverrideWithExactConfiguredQuestion && nextConfiguredQuestionAfterReply) {
    reply = buildDeterministicConfiguredLeadQuestionReply(replyLang, nextConfiguredQuestionAfterReply.label);
    askedConfiguredQuestionIdThisTurn = nextConfiguredQuestionAfterReply.id;
    rewriteUsedForTurn = false;
    finalAssistantResponseSource = "configured_override";
    outcomeDebug({
      hypothesisId: "H_ASKED_TRACKING",
      location: "app/api/chat/public/route.ts:configured-override-after-reply",
      message: "[OUTCOME_TIMING_DEBUG] exact configured question override after reply",
      data: debugLeadState({
        branch: "configured_override_after_reply",
        nextConfiguredQuestionId: nextConfiguredQuestionAfterReply.id,
        nextConfiguredQuestionLabel: nextConfiguredQuestionAfterReply.label,
      }),
    });
  }

  if (replyContainsForbiddenInternalEmail(reply, internalEmails)) {
    reply = leadSafeCaptureReply(replyLang);
  }

  if (leadPersistAttemptedThisTurn && (leadCapturedThisTurn || leadDuplicateThisTurn || leadPersistFailedThisTurn)) {
    if (presetAssistantReply) reply = presetAssistantReply;
    if (endsWithQuestion(reply)) reply = reply.replace(/[?？]+\s*$/g, ".").trim();
  }

  const mustBlockSyntheticLeadCompletion =
    salesOutcomeConfig.mode === "lead" &&
    !salesMemory.leadCaptured &&
    !hasContactInfoInCurrentUserMessage &&
    !leadPersistAttemptedThisTurn;

  if (mustBlockSyntheticLeadCompletion && isSyntheticLeadCompletionLikeReply(reply)) {
    const nextConfiguredQuestionForGuard = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory).nextQuestion;
    if (turnOrchestrationBranch === "configured_flow" && nextConfiguredQuestionForGuard) {
      reply = buildDeterministicConfiguredLeadQuestionReply(replyLang, nextConfiguredQuestionForGuard.label);
      askedConfiguredQuestionIdThisTurn = nextConfiguredQuestionForGuard.id;
      finalAssistantResponseSource = "synthetic_completion_blocked_to_configured";
    } else {
      reply = mustAskContactCaptureNow
        ? buildDeterministicLeadContactCaptureReply(replyLang)
        : buildDeterministicBusinessNarrowingReply({
            replyLang,
            turnIntent,
            context,
            socialAck: socialWellbeingTurn,
            lastUserText,
            previousAssistantText,
          });
      finalAssistantResponseSource = mustAskContactCaptureNow ? "contact_capture_prompt" : "synthetic_completion_blocked";
    }
  }

  const preOutcomeFollowUpModes = new Set(["greeting", "pure_info", "discovery", "certainty_build", "objection_handling", "pain_clarification"]);
  const shouldEnforcePreOutcomeFollowUp =
    turnOrchestrationBranch === "discovery" &&
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn &&
    !configuredFlowInProgress &&
    !deterministicContactCaptureChosen &&
    !askedConfiguredQuestionIdThisTurn &&
    (socialWellbeingTurn || preOutcomeFollowUpModes.has(greetingModeActive ? "greeting" : pureInfoModeActive ? "pure_info" : "discovery"));

  if (shouldEnforcePreOutcomeFollowUp && !endsWithQuestion(reply)) {
    reply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      socialAck: socialWellbeingTurn,
      lastUserText,
      previousAssistantText,
    });
    finalAssistantResponseSource = "pre_outcome_follow_up";
  }

  if (turnOrchestrationBranch === "discovery" && userDescribesProblemState(lastUserText) && replyUsesBadPainAcknowledgment(reply)) {
    reply = replyLang === "fi"
      ? `Ymmärrän. ${buildDeterministicBusinessNarrowingQuestion({ replyLang, turnIntent, context, lastUserText, previousAssistantText })}`
      : `I get it. ${buildDeterministicBusinessNarrowingQuestion({ replyLang, turnIntent, context, lastUserText, previousAssistantText })}`;
    finalAssistantResponseSource = "pain_ack_guard";
  }

  let cta: ChatResponse["cta"] | undefined;
  if (salesOutcomeConfig.enabled && outcomeContext.mode === "lead") {
    if (
      Boolean(salesMemory.leadCaptured) &&
      outcomeContext.leadFollowupMethod === "booking_link" &&
      outcomeContext.callToActionUrl
    ) {
      cta = {
        type: "booking",
        label: outcomeContext.callToActionLabel || "Varaa aika",
        url: outcomeContext.callToActionUrl,
        variant: "primary",
      };
    }
  } else if (salesOutcomeConfig.enabled && outcomeContext.mode === "booking") {
    const settingsBookingUrl = resolveWidgetCtaUrl(outcomeContext.callToActionUrl);
    const bookingGateAllow =
      isExplicitBookingIntent(lastUserText) ||
      isAffirmativeToBookingOffer(lastUserText, previousAssistantText) ||
      (isBuyingSignal(lastUserText) && substantiveUserTurnCount >= 2) ||
      explicitContactOrDemoRequest(lastUserText);

    if (settingsBookingUrl && bookingGateAllow) {
      const selected = selectCtaVariant({
        conversationId: sessionId!,
        primaryLabel: outcomeContext.callToActionLabel || "Varaa aika",
        secondaryLabel: salesOutcomeConfig.callToActionSecondaryLabel,
      });
      cta = {
        type: "booking",
        label: selected.label,
        url: settingsBookingUrl,
        variant: selected.variant,
      };
    }
  }

  if (cta && (cta.type === "booking" || cta.type === "product")) {
    reply = sanitizeAssistantReplyForCta({ reply, ctaType: cta.type, replyLang });
  }

  const assistantAskedForLeadContactCapture =
    salesOutcomeConfig.mode === "lead" &&
    !salesMemory.leadCaptured &&
    previousAssistantAskedContactCapture(reply) &&
    (canCaptureLeadEmail || mustAskContactCaptureNow || deterministicContactCaptureChosen);

  if (assistantAskedForLeadContactCapture) {
    salesMemory = mergeSalesMemory(salesMemory, {
      awaitingLeadContactCapture: true,
      currentLeadQuestionId: undefined,
    }) as RouteSalesMemory;
  }

  if (
    lastMessage?.role === "user" &&
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn &&
    isOutcomeLikeBinaryAssistantQuestion(reply)
  ) {
    salesMemory = {
      ...salesMemory,
      outcomeAskedAtTurn: userTurnCount,
    } as RouteSalesMemory;
  }

  await db.insert(messagesTable).values({
    conversation_id: sessionId!,
    role: "assistant",
    content: reply,
  });

  if (leadPersistAttemptedThisTurn || salesMemory.leadCaptured) {
    salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: false }) as RouteSalesMemory;
  }

  if (askedConfiguredQuestionIdThisTurn) {
    const leadQuestionsAsked = Array.from(
      new Set([...(Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : []), askedConfiguredQuestionIdThisTurn])
    ).slice(0, 8);
    salesMemory = mergeSalesMemory(salesMemory, {
      currentLeadQuestionId: askedConfiguredQuestionIdThisTurn,
      leadQuestionsAsked,
    }) as RouteSalesMemory;
    outcomeDebug({
      hypothesisId: "H_ASKED_TRACKING",
      location: "app/api/chat/public/route.ts:asked-configured-persisted",
      message: "[OUTCOME_TIMING_DEBUG] asked configured question persisted to memory",
      data: debugLeadState({
        branch: "asked_configured_persisted",
        askedConfiguredQuestionIdThisTurn,
      }),
    });
  }

  if (lastMessage?.role === "user") {
    try {
      await updateConversationSalesMemory({ conversationId: sessionId!, memory: salesMemory });
    } catch (error) {
      console.error("Sales memory update (post-assistant) failed:", error);
    }
  }

  if (activeOrganizationId && usagePlan) {
    try {
      await incrementOrganizationMessageUsage({
        organizationId: activeOrganizationId,
        userCount: lastMessage?.role === "user" ? 1 : 0,
        assistantCount: 1,
      });
    } catch (error) {
      console.error("Failed to increment organization usage:", error);
    }
  }

  if (cta && activeOrganizationId) {
    try {
      await insertCtaEvent({
        organizationId: activeOrganizationId,
        chatbotId: widgetId!,
        conversationId: sessionId!,
        ctaType: cta.type,
        ctaVariant: cta.variant,
        ctaLabel: cta.label,
        ctaUrl: cta.url,
        sourceMode: outcomeContext.mode,
        eventType: "shown",
      });
    } catch {
      // keep resilient
    }
  }

  if (isDev) {
    const leadSavedStr = leadPersistFailedThisTurn
      ? "failed"
      : leadCapturedThisTurn
      ? "yes"
      : leadDuplicateThisTurn
      ? "duplicate"
      : "no";

    console.log(
      "[CHAT_DECISION]",
      JSON.stringify({
        mode: salesOutcomeConfig.mode,
        turnIntent,
        chosenBranch: chosenOrchestrationBranch,
        reason: chosenOrchestrationReason,
        responseSource: finalAssistantResponseSource,
        leadSaved: leadSavedStr,
        rewriteUsed: rewriteUsedForTurn,
        askedConfiguredQuestionIdThisTurn,
        configuredQuestionsComplete,
      })
    );
  }

  const payload: ChatResponse = {
    response: reply,
    conversation_id: sessionId!,
    chatbot_id: widgetId!,
    ...(leadCapturedThisTurn || leadDuplicateThisTurn ? { lead_saved: true } : {}),
    ...(leadDuplicateThisTurn ? { lead_duplicate: true } : {}),
    ...(leadCapturedThisTurn || leadDuplicateThisTurn
      ? {
          lead_status_line: leadDuplicateThisTurn ? leadDuplicateStatusLine(replyLang) : leadSavedStatusLine(replyLang),
          reply_lang: replyLang,
        }
      : {}),
    ...(cta ? { cta } : {}),
    ...(isDev
      ? {
          cta_debug: {
            mode: outcomeContext.mode,
            enabled: salesOutcomeConfig.enabled,
            turnIntent,
            ctaCreated: Boolean(cta),
            ctaUrl: cta?.url ?? null,
          },
        }
      : {}),
  };

  outcomeDebug({
    hypothesisId: "H_FINAL_REPLY",
    location: "app/api/chat/public/route.ts:final-response",
    message: "final assistant response source",
    data: debugLeadState({
      branch: "final_response",
      replyPreview: redactDebugText(reply),
      responseSource: finalAssistantResponseSource,
    }),
  });

  return NextResponse.json(payload);
}
