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
  mergeSalesMemory as mergeBaseSalesMemory,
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
import {
  computeOutcomeReadinessScore,
  SERVICE_LIST_DRILLDOWN_MARKER,
  extractServiceDrilldownTopic,
  isServiceListQuestion,
  planChatTurn,
  shouldStayInServiceDrilldown,
  type ChatTurnPlan,
} from "@/lib/chat-turn-planner";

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

type PendingDiscoveryFollowUpKind = "location" | "timing" | "need" | "other";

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

type ConfiguredOutcomeBridgeIntent =
  | "affirmative_acceptance"
  | "problem_or_risk"
  | "uncertainty"
  | "urgency"
  | "goal_or_preference"
  | "declarative_state"
  | "neutral_fallback";

type ConfiguredOutcomeBridgeBuildResult = {
  reply: string;
  bridgeSentence: string;
  intent: ConfiguredOutcomeBridgeIntent;
  reason: string;
  fallbackUsed: boolean;
  acceptanceDetected: boolean;
  genericRejected: boolean;
};

type TurnOrchestrationBranch =
  | "terminal_lead_capture"
  | "direct_answer_first"
  | "clarification"
  | "configured_flow"
  | "service_drilldown"
  | "greeting"
  | "discovery";

type RouteSalesMemory = SalesMemory & {
  buyingStage?: SalesMemory["buyingStage"];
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
  pendingDiscoveryFollowUpKind?: PendingDiscoveryFollowUpKind;
  pendingDiscoveryFollowUpAskedAtTurn?: number;
  pendingDiscoveryFollowUpAnsweredAtTurn?: number;
  serviceDrilldownTopic?: string;
  serviceDrilldownStartedAtTurn?: number;
  serviceDrilldownTurns?: number;
  serviceDrilldownAnsweredOnce?: boolean;
};

function mergeSalesMemory(
  existing: RouteSalesMemory | null | undefined,
  incoming: Partial<RouteSalesMemory>
): RouteSalesMemory {
  const current = existing || {};
  const next = incoming || {};
  const merged = mergeBaseSalesMemory(current, next as Partial<SalesMemory>) as RouteSalesMemory;
  const pick = <K extends keyof RouteSalesMemory>(key: K): RouteSalesMemory[K] =>
    Object.prototype.hasOwnProperty.call(next, key) ? next[key] : current[key];

  return {
    ...merged,
    outcomeAskedAtTurn: pick("outcomeAskedAtTurn"),
    outcomeAcceptedAtTurn: pick("outcomeAcceptedAtTurn"),
    outcomeDeclinedAtTurn: pick("outcomeDeclinedAtTurn"),
    pendingDiscoveryFollowUpKind: pick("pendingDiscoveryFollowUpKind"),
    pendingDiscoveryFollowUpAskedAtTurn: pick("pendingDiscoveryFollowUpAskedAtTurn"),
    pendingDiscoveryFollowUpAnsweredAtTurn: pick("pendingDiscoveryFollowUpAnsweredAtTurn"),
    serviceDrilldownTopic: pick("serviceDrilldownTopic"),
    serviceDrilldownStartedAtTurn: pick("serviceDrilldownStartedAtTurn"),
    serviceDrilldownTurns: pick("serviceDrilldownTurns"),
    serviceDrilldownAnsweredOnce: pick("serviceDrilldownAnsweredOnce"),
  };
}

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

function sanitizeFinalAssistantReply(reply: string): string {
  let next = String(reply || "").trim();
  if (!next) return next;

  const leakPatterns = [
    /you are trained on data up to [^.?!\n]+[.?!]?/gi,
    /as an ai language model[^.?!\n]*[.?!]?/gi,
    /verified_context\s*:?[^\n]*/gi,
    /system prompt\s*:?[^\n]*/gi,
    /developer instructions?\s*:?[^\n]*/gi,
    /\b(source|chunk|metadata|debug)\s*:?[^\n]*/gi,
    /\b(?:assistant|user|system|developer)\s*:\s*[^\n]*/gi,
    /```(?:json)?[\s\S]*?```/gi,
    /\{[\s\S]*"(?:source|chunk|metadata|debug|verified_context)"[\s\S]*\}/gi,
    /hidden reasoning\s*:?[^\n]*/gi,
    /chain of thought\s*:?[^\n]*/gi,
  ];

  for (const pattern of leakPatterns) {
    next = next.replace(pattern, " ");
  }

  next = next
    .replace(/\n{2,}/g, "\n")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—:;,.]+/g, "")
    .trim();

  return next;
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
    "Mikä ois se yksi juttu, jonka haluut selvittää ennen mitään päätöstä?",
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
    /\b(material|väri|color|malli|style|koko|size|budjetti|budget|aikataulu|timeline|kiire|urgent|kestä|durab|pitkäikä|long lasting|huoleton|maintenance|quick|nope)\b/i.test(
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
  if (/\b(mitä palvelu|mitä te tarjo|mitä teette|mitä te teette|teettekö muuta|teetteko muuta|mitä muuta te|mitä kaikkea te|mitä tämä sisält|miten tämä toimii|what services|what do you (offer|do)|do you do anything else|do you offer anything else|what('s| is) included|how does (this|it) work)\b/i.test(String(lastUserText || "").toLowerCase())) {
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

function normalizeActiveConfiguredBinaryAnswer(value: string): string | null {
  const direct = normalizeBinaryLeadAnswer(value);
  if (direct) return direct;

  const raw = String(value || "").trim();
  const compact = raw.toLowerCase().replace(/\s+/g, "");
  if (/^(ktllä|ktylla|kylä|kyla|kylläa|yess|yees)$/i.test(compact)) {
    return /[äÄ]/.test(raw) ? "kyllä" : "yes";
  }
  if (/^(eii|eii?|nno|noo)$/i.test(compact)) {
    return /^(ei)/i.test(compact) ? "ei" : "no";
  }
  return null;
}

function buildBinaryLeadAnswerToken(questionLabel: string, affirmative: boolean): string {
  const labelNorm = normalize(questionLabel);
  const looksFinnish = /^(onko|kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|voisitko|sopisiko|kävisikö|kayvisiko)\b/i.test(
    labelNorm
  );
  return affirmative ? (looksFinnish ? "kyllä" : "yes") : looksFinnish ? "ei" : "no";
}

function isExistenceStyleBinaryLeadQuestion(label: string): boolean {
  const n = normalize(label);
  return (
    /^(onko|do you have|have you got|are you using|is there|are there|do you currently have|are you already using)\b/i.test(n) ||
    /\b(onko sinulla|onko sulle|onko teillä|have you got|do you have|are you using|currently have|existing|current|nykyi\w*)\b/i.test(
      n
    )
  );
}

function inferStructuredBinaryLeadPrefillAnswer(params: { questionLabel: string; value: string }): string | null {
  const value = String(params.value || "").trim();
  if (!value || /[?？]/.test(value)) return null;
  if (!isExistenceStyleBinaryLeadQuestion(params.questionLabel)) return null;
  if (
    isNoiseOnlyMessage(value) ||
    isGreetingOnlyMessage(value) ||
    isNeutralAcknowledgmentOnly(value) ||
    isWeakAffirmativeOnly(value) ||
    userExpressesFactualCorrection(value) ||
    userExpressesConfusionOrMetaComplaint(value) ||
    extractContactInfo(value).email ||
    extractPhoneFromText(value)
  ) {
    return null;
  }

  const n = normalize(value);
  if (/^(en tiedä|en tieda|en oo varma|en ole varma|not sure|idk|maybe)$/i.test(n)) return null;

  if (/\b(ei ole|ei oo|en omista|en käytä|en kayta|not yet|don't have|do not have|dont have|we don't have|i don't have|without one|none)\b/i.test(n)) {
    return buildBinaryLeadAnswerToken(params.questionLabel, false);
  }

  const declarativeEvidence =
    /\b(mun|minun|mulla|meidän|meidan|meillä|meilla|my|our|i have|we have|current|currently|existing|nykyi\w*|on|ollut|are|is)\b/i.test(
      n
    ) && !/^(ei|en|no|not)\b/i.test(n);
  const words = n.split(/\s+/).filter(Boolean);
  if (!declarativeEvidence) return null;
  if (words.length < 2 && value.length < 8) return null;

  return buildBinaryLeadAnswerToken(params.questionLabel, true);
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
  return (
    /\b(today|tomorrow|tonight|this week|next week|soon|as soon as possible|asap|monday|tuesday|wednesday|thursday|friday|saturday|sunday|päivä|paiva|viikko|kuukausi|aamu|ilta|ensi|huomenna|tänään|tanaan|maanantai|tiistai|keskiviikko|torstai|perjantai|lauantai|sunnuntai|loppuviikosta|ensi viikolla|kiire|kiireellinen|nopeasti|nopeesti)\b/i.test(
      n
    ) || /\b\d{1,2}([:.]\d{2})?\b/.test(n)
  );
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
  if (isClarificationOrInterruption(t)) return false;
  if (extractContactInfo(t).email || extractPhoneFromText(t)) return false;
  const words = normalize(t).split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.length === 1) return (words[0] || "").length >= 4;
  if (words.length === 2) return true;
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
  if (isClarificationOrInterruption(t)) return { valid: false, answerType, reason: "clarification_or_interruption" };

  if (answerType === "binary") {
    const normalized = normalizeActiveConfiguredBinaryAnswer(t);
    return normalized
      ? { valid: true, answerType, reason: "valid_binary_answer" }
      : { valid: false, answerType, reason: "invalid_binary_answer" };
  }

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
    ? normalizeActiveConfiguredBinaryAnswer(params.answer)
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
  questionLabel: string;
}): { answer: string | null; inferredFromStatement: boolean } {
  const value = String(params.value || "").trim();
  if (!value) return { answer: null, inferredFromStatement: false };

  if (params.answerType === "binary") {
    const directBinary = normalizeBinaryLeadAnswer(value);
    if (directBinary) return { answer: directBinary, inferredFromStatement: false };
    return {
      answer: inferStructuredBinaryLeadPrefillAnswer({
        questionLabel: params.questionLabel,
        value,
      }),
      inferredFromStatement: true,
    };
  }

  if (params.answerType === "timing") {
    if (/[?？]/.test(value)) return { answer: null, inferredFromStatement: false };
    if (extractContactInfo(value).email || extractPhoneFromText(value)) return { answer: null, inferredFromStatement: false };
    return { answer: hasTimingSignal(value) ? value : null, inferredFromStatement: false };
  }

  if (params.answerType === "location") {
    if (/[?？]/.test(value)) return { answer: null, inferredFromStatement: false };
    if (looksLikeBinaryAnswerText(value)) return { answer: null, inferredFromStatement: false };
    if (extractContactInfo(value).email || extractPhoneFromText(value)) return { answer: null, inferredFromStatement: false };
    if (!hasLocationSignal(value)) return { answer: null, inferredFromStatement: false };

    const words = normalize(value).split(/\s+/).filter(Boolean);
    if (words.length < 1 || words.length > 4) return { answer: null, inferredFromStatement: false };
    if (/\d/.test(value)) return { answer: null, inferredFromStatement: false };
    return { answer: value, inferredFromStatement: false };
  }

  const email = extractContactInfo(value).email;
  if (email && isValidEmail(email)) return { answer: email, inferredFromStatement: false };
  const phone = extractPhoneFromText(value);
  if (phone && isValidPhone(phone)) return { answer: phone, inferredFromStatement: false };
  return { answer: null, inferredFromStatement: false };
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
      questionLabel: params.question.label,
    });
    if (!normalizedAnswer.answer) continue;

    const promptedByAssistant = assistantQuestionMatchesStructuredLeadType({
      answerType,
      assistantText: sourceAssistantText,
      questionLabel: params.question.label,
    });

    const allowUnpromptedStructuredPrefill =
      answerType === "contact" ||
      answerType === "location" ||
      answerType === "timing" ||
      (answerType === "binary" && normalizedAnswer.inferredFromStatement);

    if (answerType !== "contact" && !promptedByAssistant && !allowUnpromptedStructuredPrefill) continue;

    return {
      answer: normalizedAnswer.answer,
      answerType,
      sourceUserText,
      sourceAssistantText,
      reason: promptedByAssistant
        ? "recent_structured_reply"
        : answerType === "contact"
        ? "recent_contact_reply"
        : "recent_structured_prefill",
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
  pendingDiscoveryFollowUpBlocksOutcome: boolean;
  leadCaptured: boolean;
}): SmartOutcomeDecision {
  if (params.leadCaptured) return { allow: false, reason: "lead_already_captured" };
  if (params.awaitingLeadContactCapture) return { allow: false, reason: "awaiting_contact_capture" };
  if (params.currentLeadQuestionId || params.leadQuestionFlowUnlocked) return { allow: false, reason: "configured_flow_active" };
  if (params.directAnswerFirstActive) return { allow: false, reason: "direct_answer_first" };
  if (params.pendingDiscoveryFollowUpBlocksOutcome) return { allow: false, reason: "pending_follow_up_just_answered" };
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
  if (params.smartOutcomeAllowed) return "discovery";
  return "discovery";
}

function detectAuthoritativeDirectAnswerTurn(params: {
  lastMessageRole?: string;
  lastUserText: string;
  context: string;
  turnIntent: TurnIntent;
  leadCaptured: boolean;
  awaitingLeadContactCapture: boolean;
  noiseUserMessage: boolean;
  greetingModeActive: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  storedValidConfiguredAnswerThisTurn: boolean;
}): { active: boolean; reason: string } {
  if (params.lastMessageRole !== "user") return { active: false, reason: "not_user_turn" };
  if (params.leadCaptured) return { active: false, reason: "lead_already_captured" };
  if (params.awaitingLeadContactCapture) return { active: false, reason: "awaiting_contact_capture" };
  if (params.noiseUserMessage) return { active: false, reason: "noise_message" };
  if (params.greetingModeActive) return { active: false, reason: "greeting_mode" };
  if (params.userCorrectionActive) return { active: false, reason: "user_correction" };
  if (params.confusionRecoveryActive) return { active: false, reason: "confusion_recovery" };
  if (params.explicitLeadInterest) return { active: false, reason: "explicit_lead_interest" };
  if (params.explicitContactOrDemo) return { active: false, reason: "explicit_contact_or_demo" };
  if (params.storedValidConfiguredAnswerThisTurn) return { active: false, reason: "configured_answer_stored" };
  if (!String(params.context || "").trim()) return { active: false, reason: "missing_verified_context" };

  const intentDrivenQuestion = new Set<TurnIntent>([
    "generic_info",
    "pricing",
    "features",
    "how_it_works",
    "comparison",
    "contact",
    "objection",
  ]).has(params.turnIntent);
  const genuineQuestionOrObjection = userMessageLooksLikeGenuineQuestionOrObjection(params.lastUserText);
  const serviceQuestion = isServiceListQuestion(params.lastUserText);

  if (genuineQuestionOrObjection) return { active: true, reason: "genuine_question_or_objection" };
  if (serviceQuestion) return { active: true, reason: "service_question" };
  if (intentDrivenQuestion) return { active: true, reason: `turn_intent_${params.turnIntent}` };

  return { active: false, reason: "no_direct_answer_signal" };
}

function containsConfiguredQuestionLabel(reply: string, questionLabel?: string | null): boolean {
  const label = String(questionLabel || "").trim();
  if (!label) return false;
  const replyNorm = normalize(String(reply || ""));
  const labelNorm = normalize(label);
  const replyLoose = normalizeCompact(String(reply || ""));
  const labelLoose = normalizeCompact(label);
  return Boolean(
    String(reply || "").includes(label) ||
      (labelNorm && replyNorm.includes(labelNorm)) ||
      (labelLoose && replyLoose.includes(labelLoose))
  );
}

function extractLeadingAnswerSentence(reply: string): string {
  const raw = String(reply || "").trim().replace(/\n+/g, " ");
  if (!raw) return raw;
  const parts = raw.split(/(?<=[.!?。！？])\s+/).filter(Boolean);
  const firstNonQuestion = parts.find((part) => !/[?？]\s*$/.test(part.trim()));
  return String(firstNonQuestion || parts[0] || raw).trim();
}

function rewriteDirectAnswerReplyWithSafeFollowUp(params: {
  reply: string;
  replyLang: "fi" | "en";
  turnIntent: TurnIntent;
  context: string;
  lastUserText: string;
  previousAssistantText?: string;
}): string {
  const answerSentence = extractLeadingAnswerSentence(params.reply).replace(/[?？]+\s*$/g, ".").trim();
  const followUp = buildDirectAnswerFollowUpQuestion({
    replyLang: params.replyLang,
    turnIntent: params.turnIntent,
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
  });
  return truncateToTwoSentences(`${answerSentence} ${followUp}`.trim());
}

function isProvider429Error(error: unknown): boolean {
  const status = Number((error as any)?.status || (error as any)?.statusCode || 0);
  if (status === 429) return true;
  return /\b429\b|too many requests|rate limit/i.test(String((error as any)?.message || ""));
}

function buildChatTurnDebugHash(text: string, userTurnCount: number): string {
  const raw = `${normalizeCompact(text)}|${userTurnCount}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16);
}

function isAffirmativeAcceptanceBridgeCandidate(params: {
  lastUserText: string;
  previousAssistantText?: string;
}): boolean {
  const text = String(params.lastUserText || "").trim();
  if (!text) return false;

  const normalized = normalize(text);
  const shortAffirmative =
    Boolean(normalizeBinaryLeadAnswer(text)) ||
    isWeakAffirmativeOnly(text) ||
    /\b(sounds good|works for me|go ahead|let s do it|let's do it|let s go with that|let's go with that)\b/i.test(
      normalized
    );

  if (!shortAffirmative) return false;

  const previous = String(params.previousAssistantText || "").trim();
  if (!previous) return true;

  return /[?？]\s*$/.test(previous) || previousAssistantWasOutcomeLike(previous);
}

function pickDeterministicBridgeVariant(seedSource: string, variants: string[]): string {
  if (!variants.length) return "";
  const seed = String(seedSource || "");
  const hash = seed.split("").reduce((sum, ch, index) => sum + ch.charCodeAt(0) * (index + 1), 0);
  return variants[Math.abs(hash) % variants.length] || variants[0];
}

function configuredOutcomeTextForms(text: string): { normalized: string; compact: string; words: string[] } {
  const normalized = normalize(text);
  return {
    normalized,
    compact: normalizeCompact(text),
    words: normalized.split(/\s+/).filter(Boolean),
  };
}

function configuredOutcomeMatchesAny(params: { normalized: string; compact: string; patterns: RegExp[] }): boolean {
  return params.patterns.some((pattern) => pattern.test(params.normalized) || pattern.test(params.compact));
}

function looksLikeMeaningfulDeclarativeState(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || /[?？]/.test(raw)) return false;
  if (isNoiseOnlyMessage(raw) || isGreetingOnlyMessage(raw) || isNeutralAcknowledgmentOnly(raw)) return false;
  if (looksLikeBinaryAnswerText(raw)) return false;
  if (userExpressesFactualCorrection(raw) || userExpressesConfusionOrMetaComplaint(raw)) return false;
  if (extractContactInfo(raw).email || extractPhoneFromText(raw)) return false;

  const { normalized, compact, words } = configuredOutcomeTextForms(raw);
  if (words.length < 2 || words.length > 12) return false;

  const declarativeCue =
    /\b(on|olla|olisi|ois|voisi|näyttää|nayttaa|tuntuu|kuulostaa|looks|seems|feels|sounds|is|are|we are|we're|it is|it's)\b/i.test(
      normalized
    ) ||
    /\b(mun|mulla|meillä|meilla|meidän|meidan|my|our|we|it|this|se|tää|taa)\b/i.test(normalized);
  const stateCue = configuredOutcomeMatchesAny({
    normalized,
    compact,
    patterns: [
      /\b(huon\w*|vanh\w*|outdated|old|mess\w*|slow\w*|heavy|behind|overwhelmed|stuck|bad|poor|worn)\b/i,
      /\b(kunnos\w*|shape|state|condition|tila\w*|tilanne\w*)\b/i,
      /\b(need\w*|tarvi\w*|hae\w*|want\w*|prefer\w*|goal\w*|toive\w*|tavoit\w*)\b/i,
    ],
  });

  return declarativeCue || stateCue;
}

function inferConfiguredOutcomeBridgeIntent(params: {
  lastUserText: string;
  previousAssistantText?: string;
}): { intent: ConfiguredOutcomeBridgeIntent; reason: string; acceptanceDetected: boolean } {
  const text = String(params.lastUserText || "").trim();
  const forms = configuredOutcomeTextForms(text);
  const acceptanceDetected = isAffirmativeAcceptanceBridgeCandidate({
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
  });

  if (acceptanceDetected) {
    return { intent: "affirmative_acceptance", reason: "affirmative_acceptance", acceptanceDetected: true };
  }

  if (!forms.normalized) {
    return { intent: "neutral_fallback", reason: "empty_user_text", acceptanceDetected: false };
  }

  if (
    configuredOutcomeMatchesAny({
      normalized: forms.normalized,
      compact: forms.compact,
      patterns: [
        /\b(pelott\w*|huolett\w*|risk\w*|epäily\w*|epaily\w*|concern\w*|afraid|damage\w*|vahinko\w*)\b/i,
        /\b(ongelm\w*|vika\w*|rikk\w*|hajon\w*|broken|notworking|failing|outdated|mess\w*|slow\w*|old|vanh\w*|huon\w*|poor|worn)\b/i,
        /\b(kunnos\w*|condition|state|shape)\b/i,
      ],
    })
  ) {
    return { intent: "problem_or_risk", reason: "problem_or_risk_signal", acceptanceDetected: false };
  }

  if (
    hasTimingSignal(text) ||
    configuredOutcomeMatchesAny({
      normalized: forms.normalized,
      compact: forms.compact,
      patterns: [/\b(asap|urgent\w*|soon|quick\w*|fast\w*|heti|kiire\w*|nope\w*)\b/i],
    })
  ) {
    return { intent: "urgency", reason: "urgency_signal", acceptanceDetected: false };
  }

  if (
    configuredOutcomeMatchesAny({
      normalized: forms.normalized,
      compact: forms.compact,
      patterns: [
        /\b(en tied\w*|en tii\w*|epäsel\w*|epasel\w*|epärö\w*|eparoi\w*|varma|unsure|not sure|unclear|confus\w*|don'?t know|dontknow)\b/i,
      ],
    })
  ) {
    return { intent: "uncertainty", reason: "uncertainty_signal", acceptanceDetected: false };
  }

  if (
    configuredOutcomeMatchesAny({
      normalized: forms.normalized,
      compact: forms.compact,
      patterns: [
        /\b(halu\w*|toivo\w*|prefer\w*|goal\w*|want\w*|would like|looking for|leaning toward|hae\w*|modern\w*|premium|simple\w*|style\w*|look\w*|feel\w*|lowmaintenance|quality)\b/i,
      ],
    })
  ) {
    return { intent: "goal_or_preference", reason: "goal_or_preference_signal", acceptanceDetected: false };
  }

  if (looksLikeMeaningfulDeclarativeState(text)) {
    return { intent: "declarative_state", reason: "meaningful_declarative_state", acceptanceDetected: false };
  }

  return { intent: "neutral_fallback", reason: "neutral_fallback", acceptanceDetected: false };
}

function buildConfiguredOutcomeBridgeSentence(params: {
  replyLang: "fi" | "en";
  intent: ConfiguredOutcomeBridgeIntent;
  lastUserText: string;
  questionLabel: string;
}): string {
  const lastUserText = String(params.lastUserText || "").trim();
  const normalizedBinary = normalizeBinaryLeadAnswer(lastUserText);
  const normalizedBinaryNorm = normalize(normalizedBinary || "");
  const shortAnswerWordCount = normalize(lastUserText).split(/\s+/).filter(Boolean).length;
  const shortAnswer = !/[?？]/.test(lastUserText) && shortAnswerWordCount > 0 && shortAnswerWordCount <= 4;
  const negativeBinary =
    Boolean(normalizedBinary) &&
    /^(ei|en|ei kiitos|en kiitos|no|nope|not now|maybe later)$/i.test(normalizedBinaryNorm);
  const shortPreferenceLike =
    shortAnswer &&
    params.intent === "goal_or_preference" &&
    !negativeBinary;

  const fiByIntent: Record<ConfiguredOutcomeBridgeIntent, string[]> = {
    affirmative_acceptance: [
      "Tuosta saa jo hyvän suunnan.",
      "Nyt tiedän paremmin mistä lähdetään.",
      "Tästä saa jo aika hyvän kuvan.",
    ],
    problem_or_risk: [
      "Toi kuulostaa siltä, että se kannattaa katsoa ajoissa.",
      "Tuossa on ihan oikea huoli taustalla.",
      "Toi on juuri sellainen juttu, joka kannattaa ottaa kiinni nyt.",
    ],
    uncertainty: [
      "Ei mitään, katsotaan tätä yhdessä.",
      "Tuossa ei tarvitse arvailla yksin.",
      "Selkeytetään tätä niin tiedät paremmin missä mennään.",
    ],
    urgency: [
      "Jos tämä on ajankohtainen nyt, seuraava askel kannattaa rajata heti oikein.",
      "Jos aikataulu painaa, tämä kannattaa ottaa saman tien kiinni.",
      "Jos haluat tämän liikkeelle nopeasti, tämä on hyvä varmistaa heti.",
    ],
    goal_or_preference: [
      "Toi kuulostaa hyvältä suunnalta.",
      "Tuosta näkee jo paremmin, mitä sä haet.",
      "Tuon pohjalta tätä on helpompi viedä oikeaan suuntaan.",
    ],
    declarative_state: [
      "Toi kertoo jo aika hyvin, missä mennään.",
      "Tuosta saa jo hyvän kuvan tilanteesta.",
      "Tuon perusteella suunta alkaa jo hahmottua.",
    ],
    neutral_fallback: [
      "Tuosta saa jo hyvän kuvan tilanteesta.",
      "Toi kertoo jo hyvin, mihin suuntaan tätä kannattaa viedä.",
      "Tuon perusteella tätä on helpompi jatkaa fiksusti.",
    ],
  };
  const enByIntent: Record<ConfiguredOutcomeBridgeIntent, string[]> = {
    affirmative_acceptance: [
      "Good, that already gives this a clear direction.",
      "Good, that gives me a much better starting point.",
      "Good, that already helps narrow this down properly.",
    ],
    problem_or_risk: [
      "That sounds like something worth checking before it gets worse.",
      "I can see why that would be on your mind.",
      "That does sound worth getting on top of now.",
    ],
    uncertainty: [
      "No problem, we can narrow that down together.",
      "You don't need to guess your way through that.",
      "We can make that a lot clearer from here.",
    ],
    urgency: [
      "If timing matters here, it's worth lining up the next step properly now.",
      "If this needs to move soon, this is worth locking in now.",
      "If you want to move quickly on this, it's worth getting this part clear now.",
    ],
    goal_or_preference: [
      "That sounds like a good direction.",
      "That already gives a clearer picture of what you're after.",
      "That makes the direction a lot clearer.",
    ],
    declarative_state: [
      "That already gives a clearer picture of the situation.",
      "That tells me a lot more about where things stand.",
      "That makes the direction a lot clearer from here.",
    ],
    neutral_fallback: [
      "That gives a clearer picture of the situation.",
      "That already makes the direction clearer.",
      "That gives a more solid sense of where this stands.",
    ],
  };
  const fiShortNegative = [
    "Tuosta näkee jo paremmin, missä mennään.",
    "Hyvä, silloin lähtökohta on heti selkeämpi.",
    "Noin tämä rajautuu jo paljon paremmin.",
  ];
  const enShortNegative = [
    "That already makes the starting point a lot clearer.",
    "That helps narrow the situation down right away.",
    "That gives a much clearer sense of where things stand.",
  ];
  const fiShortPreference = [
    "Hyvä suunta, tuosta näkee jo paremmin mitä sä haet.",
    "Tuosta saa heti paremman kuvan siitä, mitä tavoitellaan.",
    "Tuon pohjalta tätä on helpompi viedä oikeaan suuntaan.",
  ];
  const enShortPreference = [
    "Good direction, that already gives a clearer sense of what you're after.",
    "That gives a much better sense of the result you're aiming for.",
    "That makes the direction a lot clearer from here.",
  ];

  const pool =
    params.replyLang === "fi"
      ? negativeBinary
        ? fiShortNegative
        : shortPreferenceLike
        ? fiShortPreference
        : fiByIntent[params.intent]
      : negativeBinary
      ? enShortNegative
      : shortPreferenceLike
      ? enShortPreference
      : enByIntent[params.intent];
  return pickDeterministicBridgeVariant(`${normalizeCompact(lastUserText)}|${normalize(params.questionLabel)}|${params.intent}`, pool);
}

function configuredOutcomeBridgeLooksGeneric(sentence: string): boolean {
  const raw = String(sentence || "").trim();
  if (!raw) return true;
  const n = normalize(raw);
  const compact = normalizeCompact(raw);

  return (
    /^(selvä|jees|okei|ok|hyvä nosto|hyvä juttu|mennään siitä|jatketaan tästä)\b/i.test(raw) ||
    /\b(jatketaan tästä|mennään tuolla|mennään siitä|seuraava askel|helpompi rajata|looginen|natural step|next logical step|next sensible step|move forward|take the next step)\b/i.test(
      n
    ) ||
    /\b(tuonpohjalta|helpompirajata|jatketaantasta)\b/i.test(compact)
  );
}

function buildConfiguredOutcomeBridgeFallback(params: {
  replyLang: "fi" | "en";
  intent: ConfiguredOutcomeBridgeIntent;
  lastUserText: string;
  questionLabel: string;
}): string {
  const safeIntent = params.intent === "neutral_fallback" ? "declarative_state" : params.intent;
  return buildConfiguredOutcomeBridgeSentence({
    replyLang: params.replyLang,
    intent: safeIntent,
    lastUserText: `${params.lastUserText} ${params.questionLabel}`.trim(),
    questionLabel: params.questionLabel,
  }).trim();
}

function buildConfiguredQuestionChainReply(params: {
  replyLang: "fi" | "en";
  questionLabel: string;
  lastUserText: string;
  previousAssistantText?: string;
}): ConfiguredOutcomeBridgeBuildResult {
  const label = String(params.questionLabel || "").trim();
  const intentInference = inferConfiguredOutcomeBridgeIntent({
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
  });
  const bridgeSentence = buildConfiguredOutcomeBridgeSentence({
    replyLang: params.replyLang,
    intent: intentInference.intent,
    lastUserText: params.lastUserText,
    questionLabel: label,
  }).trim();

  const fallbackBridge = buildConfiguredOutcomeBridgeFallback({
    replyLang: params.replyLang,
    intent: intentInference.intent,
    lastUserText: params.lastUserText,
    questionLabel: label,
  });

  const genericRejected = Boolean(bridgeSentence) && configuredOutcomeBridgeLooksGeneric(bridgeSentence);
  const safeBridge = bridgeSentence && !genericRejected ? bridgeSentence : fallbackBridge;
  const fallbackUsed = !bridgeSentence || genericRejected;
  const reply = `${safeBridge} ${label}`.trim();

  return {
    reply,
    bridgeSentence: safeBridge,
    intent: fallbackUsed && intentInference.intent === "neutral_fallback" ? "declarative_state" : intentInference.intent,
    reason: fallbackUsed ? `fallback_${intentInference.reason}` : intentInference.reason,
    fallbackUsed,
    acceptanceDetected: intentInference.acceptanceDetected,
    genericRejected,
  };
}

function buildDeterministicLeadContactCaptureReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Heitä vaan sposti tai numero, niin laitan tän etenemään?"
    : "Send your email or phone number and I'll get this moving?";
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

function buildDeterministicClarificationReply(params: {
  replyLang: "fi" | "en";
  previousAssistantText?: string;
}): string {
  const previous = String(params.previousAssistantText || "").trim();

  if (previousAssistantAskedLocationQuestion(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin siis sitä, missä päin tää olisi ajankohtainen. Missä päin tätä mietit?"
      : "I meant which area this would be relevant in. Which area are you thinking about?";
  }

  if (isTimingLikeLeadText(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin siis aikataulua. Milloin tämän pitäisi edetä?"
      : "I meant the timing. When would you want this to move?";
  }

  if (previousAssistantAskedContactCapture(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin sitä, että voit laittaa tähän spostin tai numeron. Kumpi on sulle helpompi?"
      : "I meant you can send your email or phone number here. Which one is easier for you?";
  }

  if (previous && /[?？]\s*$/.test(previous)) {
    return params.replyLang === "fi"
      ? `Tarkotin siis tätä. ${truncateToTwoSentences(previous)}`
      : `I meant this. ${truncateToTwoSentences(previous)}`;
  }

  return params.replyLang === "fi"
    ? "Tarkotan tätä vähän selkeämmin. Mikä kohta jäi epäselväksi?"
    : "Let me put that more clearly. Which part felt unclear?";
}

function previousAssistantAskedLocationQuestion(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || !/[?？]/.test(raw)) return false;
  const n = normalize(raw);
  return /\b(missä|missa|missä päin|missa pain|millä alueella|milla alueella|where are you|which area|what area|what city|which city|location)\b/i.test(
    n
  );
}

function isNeedLikeDiscoveryFollowUpText(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || !/[?？]/.test(raw)) return false;
  if (previousAssistantAskedContactCapture(raw)) return false;
  if (previousAssistantAskedLocationQuestion(raw)) return false;
  if (isTimingLikeLeadText(raw)) return false;

  const n = normalize(raw);
  if (!/^(mikä|mika|mitä|mita|miten|what|which|how|onko|is|are)\b/i.test(n)) return false;

  return /\b(ajankohtaisin|tärkein|tärkeämpää|tarkein|tarkeampaa|huolettaa|kiire|priority|important|main thing|worries|urgent|relevant|solve|get sorted|difference|feature)\b/i.test(
    n
  );
}

function detectDiscoveryFollowUpKind(text: string): PendingDiscoveryFollowUpKind | null {
  const raw = String(text || "").trim();
  if (!raw || !/[?？]/.test(raw)) return null;
  if (previousAssistantAskedContactCapture(raw)) return null;
  if (isOutcomeLikeBinaryAssistantQuestion(raw) || previousAssistantWasOutcomeLike(raw)) return null;
  if (previousAssistantAskedLocationQuestion(raw) || isLocationLikeLeadText(raw)) return "location";
  if (isTimingLikeLeadText(raw)) return "timing";
  if (isNeedLikeDiscoveryFollowUpText(raw)) return "need";
  if (/^(mikä|mika|mitä|mita|miten|what|which|how|onko|is|are)\b/i.test(normalize(raw))) return "other";
  return null;
}

function userReplyMatchesPendingDiscoveryFollowUp(params: {
  kind?: PendingDiscoveryFollowUpKind;
  lastUserText: string;
}): boolean {
  const raw = String(params.lastUserText || "").trim();
  if (!raw) return false;
  if (userMessageLooksLikeGenuineQuestionOrObjection(raw)) return false;
  if (isGreetingOnlyMessage(raw) || isNoiseOnlyMessage(raw)) return false;
  if (userExpressesFactualCorrection(raw) || userExpressesConfusionOrMetaComplaint(raw)) return false;

  if (params.kind === "location") {
    return hasLocationSignal(raw) && !extractContactInfo(raw).email && !extractPhoneFromText(raw);
  }

  if (params.kind === "timing") {
    return hasTimingSignal(raw) && !extractContactInfo(raw).email && !extractPhoneFromText(raw);
  }

  if (params.kind === "need") {
    return isSubstantiveFreeTextAnswer(raw) || hasRealBusinessSignal(raw, detectTurnIntent(raw) as ChatTurnIntent);
  }

  if (params.kind === "other") {
    return raw.length >= 2;
  }

  return false;
}

function buildDeterministicNeedAfterLocationReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Mikä siellä ois ajankohtaisin juttu saada kuntoon just nyt?"
    : "What would you want to get sorted there first?";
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

function buildDirectAnswerFollowUpQuestion(params: {
  replyLang: "fi" | "en";
  turnIntent: TurnIntent;
  lastUserText?: string;
  previousAssistantText?: string;
}): string {
  const last = String(params.lastUserText || "");
  const lastNorm = normalize(last);

  if (isServiceListQuestion(last)) {
    return params.replyLang === "fi"
      ? "Liittyykö tää enemmän uuteen tekemiseen vai nykyisen parantamiseen?"
      : "Is this more about something new, or improving what you already have?";
  }

  if (/\b(missä|missa|where)\b/i.test(lastNorm)) {
    return params.replyLang === "fi"
      ? "Liittyykö tää enemmän uuteen projektiin vai nykyisen tilanteen parantamiseen?"
      : "Is this more about a new project, or improving the current setup?";
  }

  if (params.turnIntent === "pricing") {
    return params.replyLang === "fi"
      ? "Onko tässä sulle tärkeämpää laajuus, aikataulu vai budjetti?"
      : "Is scope, timing, or budget the biggest factor for you here?";
  }

  if (params.turnIntent === "how_it_works") {
    return params.replyLang === "fi"
      ? "Mikä osa tästä kiinnostaa sua eniten?"
      : "Which part of this would you want to understand better?";
  }

  if (params.turnIntent === "comparison" || params.turnIntent === "features") {
    return params.replyLang === "fi"
      ? "Mikä ero tai ominaisuus ratkaisee tässä eniten?"
      : "Which difference or feature matters most here?";
  }

  if (params.turnIntent === "objection") {
    return params.replyLang === "fi"
      ? "Mikä tässä mietityttää sua eniten?"
      : "What's the main thing you're unsure about here?";
  }

  return params.replyLang === "fi"
    ? "Liittyykö tää enemmän uuteen tarpeeseen vai nykyisen parantamiseen?"
    : "Is this more about a new need, or improving what you already have?";
}

function isTooEarlyForOutcomeAfterSinglePainSignal(params: {
  lastUserText: string;
  hadPainPointBeforeThisTurn: boolean;
  explicitLeadInterest: boolean;
  meaningfulLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  acceptedPreviousOutcomeOffer: boolean;
  configuredFlowAlreadyActive: boolean;
  currentLeadQuestionId: boolean;
  awaitingLeadContactCapture: boolean;
  storedValidConfiguredAnswerThisTurn: boolean;
}): boolean {
  if (!userDescribesProblemState(params.lastUserText)) return false;
  if (params.hadPainPointBeforeThisTurn) return false;
  if (params.explicitLeadInterest || params.meaningfulLeadInterest || params.explicitContactOrDemo) return false;
  if (params.acceptedPreviousOutcomeOffer) return false;
  if (params.configuredFlowAlreadyActive || params.currentLeadQuestionId || params.awaitingLeadContactCapture) return false;
  if (params.storedValidConfiguredAnswerThisTurn) return false;
  if (hasTimingSignal(params.lastUserText)) return false;
  return true;
}

function shouldRequireHumanDiscoveryBridge(params: {
  lastUserText: string;
  hadPainPointBeforeThisTurn: boolean;
  explicitLeadInterest: boolean;
  meaningfulLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  acceptedPreviousOutcomeOffer: boolean;
  configuredFlowAlreadyActive: boolean;
  currentLeadQuestionId: boolean;
  awaitingLeadContactCapture: boolean;
  storedValidConfiguredAnswerThisTurn: boolean;
}): { required: boolean; reason: string } {
  if (
    isTooEarlyForOutcomeAfterSinglePainSignal({
      lastUserText: params.lastUserText,
      hadPainPointBeforeThisTurn: params.hadPainPointBeforeThisTurn,
      explicitLeadInterest: params.explicitLeadInterest,
      meaningfulLeadInterest: params.meaningfulLeadInterest,
      explicitContactOrDemo: params.explicitContactOrDemo,
      acceptedPreviousOutcomeOffer: params.acceptedPreviousOutcomeOffer,
      configuredFlowAlreadyActive: params.configuredFlowAlreadyActive,
      currentLeadQuestionId: params.currentLeadQuestionId,
      awaitingLeadContactCapture: params.awaitingLeadContactCapture,
      storedValidConfiguredAnswerThisTurn: params.storedValidConfiguredAnswerThisTurn,
    })
  ) {
    return { required: true, reason: "single_pain_signal_needs_bridge" };
  }

  return { required: false, reason: "bridge_not_required" };
}

function buildHumanDiscoveryBridgeSeed(params: {
  replyLang: "fi" | "en";
  lastUserText: string;
  previousAssistantText?: string;
  turnIntent: TurnIntent;
}): string {
  const raw = String(params.lastUserText || "").trim();
  const n = normalize(raw);

  if (previousAssistantAskedLocationQuestion(params.previousAssistantText || "") && hasLocationSignal(raw)) {
    return params.replyLang === "fi" ? `Okei, eli ${raw.replace(/[.!?？]+$/g, "")}.` : `Okay, so ${raw.replace(/[.!?？]+$/g, "")}.`;
  }

  if (hasTimingSignal(raw)) {
    return params.replyLang === "fi" ? "Hyvä tietää toi aikataulu." : "Good to know the timing.";
  }

  if (userDescribesProblemState(raw)) {
    if (/\b(vuoto|vuotaa|vaurio|rikki|broken|damage)\b/i.test(n)) {
      return params.replyLang === "fi"
        ? "Tuollainen kannattaa yleensä ottaa kiinni ajoissa."
        : "That’s usually the kind of thing worth catching early.";
    }

    return params.replyLang === "fi"
      ? "Tuossa kohtaa sitä alkaa ihan syystä miettiä, mihin suuntaan toi on menossa."
      : "At that point it makes sense to start thinking where this is heading.";
  }

  if (params.turnIntent === "pricing") {
    return params.replyLang === "fi"
      ? "Hintaa on helpompi arvioida, kun tiedän vähän tarkemmin mitä sä painotat."
      : "It’s easier to gauge the price once I know what you care about most.";
  }

  return params.replyLang === "fi"
    ? "Tuosta saa jo paremman kuvan siitä, mitä haet."
    : "That gives a clearer picture of what you're after.";
}

function humanizePreOutcomeReply(params: {
  replyLang: "fi" | "en";
  reply: string;
  lastUserText: string;
  previousAssistantText?: string;
  turnIntent: TurnIntent;
  branch: TurnOrchestrationBranch | null;
  responseSource: string;
}): { reply: string; changed: boolean; reason: string; source: string } {
  const rawReply = String(params.reply || "").trim();
  if (!rawReply) return { reply: rawReply, changed: false, reason: "empty_reply", source: params.responseSource };

  const shouldHumanizeBranch =
    params.branch === "discovery" ||
    params.branch === "direct_answer_first" ||
    params.branch === "service_drilldown";
  const exactReplyProtected = new Set([
    "exact_configured_question",
    "exact_contact_capture",
    "terminal_lead_reply",
    "post_lead",
    "correction",
  ]);

  if (!shouldHumanizeBranch || exactReplyProtected.has(params.responseSource) || !endsWithQuestion(rawReply)) {
    return { reply: rawReply, changed: false, reason: "humanization_skipped", source: params.responseSource };
  }

  const sentences = rawReply
    .replace(/\n+/g, " ")
    .split(/(?<=[.!?。！？])\s+/)
    .filter(Boolean);
  let questionSentence = rawReply;
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    if (/[?？]\s*$/.test(sentences[i].trim())) {
      questionSentence = sentences[i];
      break;
    }
  }
  const bridge = buildHumanDiscoveryBridgeSeed({
    replyLang: params.replyLang,
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
    turnIntent: params.turnIntent,
  });

  const looksMechanical =
    /^(selvä|hyvä juttu|hyvä nosto|mennään siitä|jatketaan tästä|ymmärrän|got it|gotcha|okay|ok)\b/i.test(rawReply) ||
    /\b(on loistava paikka|is a great place)\b/i.test(normalize(rawReply)) ||
    params.responseSource === "need_after_location" ||
    params.responseSource === "social_business_narrowing" ||
    params.responseSource === "business_narrowing" ||
    params.responseSource === "pre_outcome_follow_up" ||
    params.responseSource === "pain_ack_guard" ||
    params.responseSource === "hardcoded_fallback";

  if (!looksMechanical) {
    return { reply: rawReply, changed: false, reason: "already_human_enough", source: params.responseSource };
  }

  const nextReply = truncateToTwoSentences(`${bridge} ${questionSentence}`.trim());
  const source = params.branch === "direct_answer_first" ? "direct_answer_humanized" : "humanized_discovery";
  return {
    reply: nextReply,
    changed: nextReply !== rawReply,
    reason: looksMechanical ? "mechanical_deterministic_reply" : "pre_outcome_humanization",
    source,
  };
}

type PreferenceDrilldownMode =
  | "style_preference"
  | "practical_preference"
  | "speed_preference"
  | "quality_preference"
  | "general_preference";

function isPreferenceShapingSignal(text: string): { detected: boolean; mode: PreferenceDrilldownMode } {
  const raw = String(text || "").trim();
  if (!raw || /[?？]/.test(raw)) return { detected: false, mode: "general_preference" };
  if (
    isNoiseOnlyMessage(raw) ||
    isGreetingOnlyMessage(raw) ||
    isNeutralAcknowledgmentOnly(raw) ||
    isWeakAffirmativeOnly(raw) ||
    Boolean(normalizeBinaryLeadAnswer(raw)) ||
    userExpressesFactualCorrection(raw) ||
    userExpressesConfusionOrMetaComplaint(raw) ||
    explicitContactOrDemoRequest(raw) ||
    Boolean(extractContactInfo(raw).email) ||
    Boolean(extractPhoneFromText(raw))
  ) {
    return { detected: false, mode: "general_preference" };
  }

  const n = normalize(raw);
  const words = n.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 10) return { detected: false, mode: "general_preference" };

  const styleLike =
    /\b(modern|moderni|classic|klassinen|perinteinen|minimal|minimalist|simple|simpler|sleek|clean|siisti|tyyli|style|look|looks|dark|light|tumma|vaalea|colour|color|tumman)\b/i.test(
      n
    );
  if (styleLike) return { detected: true, mode: "style_preference" };

  const practicalLike =
    /\b(low maintenance|maintenance|huoleton|huolett|helppo|easy|practical|käytännöll|kaytannoll|durable|kestävä|kestava|long lasting|pitkäikä|pitkaika)\b/i.test(
      n
    );
  if (practicalLike) return { detected: true, mode: "practical_preference" };

  const speedLike =
    /\b(nopea|nopeasti|quick|fast|asap|simple as possible|mahdollisimman nopea)\b/i.test(n);
  if (speedLike) return { detected: true, mode: "speed_preference" };

  const qualityLike =
    /\b(premium|laadukas|quality|high end|high-end|budget|affordable|halpa|cheap|more premium|enemmän premium|enemman premium)\b/i.test(
      n
    );
  if (qualityLike) return { detected: true, mode: "quality_preference" };

  const generalPreferenceCue =
    /\b(voisi|vois|ehkä|maybe|perhaps|mieluum|min|rather|more|less|something|joku|jokin|sounds nice|looks nice|good fit|good option|hyvä|hyva|siisti)\b/i.test(
      n
    );
  if (generalPreferenceCue || (words.length >= 2 && words.length <= 8 && !hasTimingSignal(raw) && !hasLocationSignal(raw))) {
    return { detected: true, mode: "general_preference" };
  }

  return { detected: false, mode: "general_preference" };
}

function buildPreferenceDrilldownReply(params: {
  replyLang: "fi" | "en";
  lastUserText: string;
  mode: PreferenceDrilldownMode;
}): string {
  const fiByMode: Record<PreferenceDrilldownMode, string[]> = {
    style_preference: [
      "Joo, toi voi antaa just oikean fiiliksen tähän. Onko sulle tärkeämpää tyyli, helppous vai että lopputulos kestää hyvin aikaa?",
      "Jep, toi kuulostaa selvältä suunnalta. Painaako tossa eniten ulkonäkö, huolettomuus vai että valinta tuntuu pitkälläkin aikavälillä oikealta?",
    ],
    practical_preference: [
      "Joo, eli haet mahdollisimman helppoa ratkaisua. Onko sulle tärkeämpää vaivattomuus, hinta vai että tämä toimii pitkään ilman säätöä?",
      "Kuulostaa siltä, että helppous painaa tässä. Meneekö sulle tärkeimpänä huolettomuus, budjetti vai pitkä käyttöikä?",
    ],
    speed_preference: [
      "Joo, eli haluat mennä tässä aika suoraviivaisesti. Painaako eniten nopeus, kustannus vai se että lopputulos osuu kunnolla maaliin?",
      "Okei, eli tässä saa edetä ripeästi. Onko sulle tärkeämpää vauhti, helppous vai että ratkaisu kestää hyvin aikaa?",
    ],
    quality_preference: [
      "Joo, eli haet enemmän laatua kuin halvinta vaihtoehtoa. Onko sulle tärkeämpää premium-fiilis, huolettomuus vai että kustannus pysyy järkevänä?",
      "Hyvä suunta, jos haet kunnolla toimivaa lopputulosta. Painaako sulle eniten laatu, pitkä käyttöikä vai että budjetti pysyy hallussa?",
    ],
    general_preference: [
      "Joo, toi on ihan varteenotettava suunta. Mikä tossa painaa eniten: hinta, helppous vai lopputulos?",
      "Jep, toi voisi toimia hyvin. Onko sulle tärkeintä käytännöllisyys, fiilis vai että ratkaisu pysyy budjetissa?",
    ],
  };
  const enByMode: Record<PreferenceDrilldownMode, string[]> = {
    style_preference: [
      "Yeah, that could give this exactly the right feel. What matters more to you there: the look, ease, or something that still feels right long term?",
      "That sounds like a clear direction. Is it more about style, low hassle, or picking something that ages well?",
    ],
    practical_preference: [
      "Yeah, so you're leaning toward the easiest option to live with. What matters most there: low hassle, price, or something that keeps working well over time?",
      "Sounds like ease matters here. Is the main thing low maintenance, budget, or long-term reliability?",
    ],
    speed_preference: [
      "Yeah, so you'd rather keep this moving. What matters most there: speed, cost, or making sure the end result really lands?",
      "Okay, so this needs to move pretty cleanly. Is the bigger priority speed, simplicity, or something that holds up well over time?",
    ],
    quality_preference: [
      "Yeah, so you're leaning more toward quality than the cheapest option. What matters most there: premium feel, low hassle, or keeping the cost sensible?",
      "That makes sense if you want something solid. Is the bigger priority quality, long-term value, or staying within a tighter budget?",
    ],
    general_preference: [
      "Yeah, that sounds like a solid direction. What matters most there: cost, ease, or the end result itself?",
      "That could work well. Is the bigger priority practicality, feel, or keeping the budget under control?",
    ],
  };

  const pool = params.replyLang === "fi" ? fiByMode[params.mode] : enByMode[params.mode];
  return pickDeterministicBridgeVariant(`${normalize(params.lastUserText)}|${params.mode}`, pool);
}

function humanizeServiceDrilldownReply(params: {
  replyLang: "fi" | "en";
  reply: string;
  lastUserText: string;
  previousAssistantText?: string;
  turnIntent: TurnIntent;
  responseSource: string;
}): {
  reply: string;
  changed: boolean;
  reason: string;
  source: string;
  preferenceSignalDetected?: boolean;
  chosenReplyMode?: string;
} {
  const preferenceSignal = isPreferenceShapingSignal(params.lastUserText);
  const serviceFallback = preferenceSignal.detected
    ? buildPreferenceDrilldownReply({
        replyLang: params.replyLang,
        lastUserText: params.lastUserText,
        mode: preferenceSignal.mode,
      })
    : params.replyLang === "fi"
    ? "Joo, otetaan sitä vähän tarkemmin. Mikä tossa painaa eniten: helppous, hinta vai lopputulos?"
    : "Yeah, let's narrow that down a bit. What matters most there: ease, price, or the end result?";

  const rawReply = String(params.reply || "").trim();
  if (
    isOutcomeLikeBinaryAssistantQuestion(rawReply) ||
    /^(selvä|got it|okay|ok)\b/i.test(rawReply) ||
    /\b(kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|inspection|demo|quote|arvio|tarkastus)\b/i.test(normalize(rawReply))
  ) {
    return {
      reply: truncateToTwoSentences(serviceFallback),
      changed: truncateToTwoSentences(serviceFallback) !== rawReply,
      reason: preferenceSignal.detected ? "preference_shaping_signal" : "service_drilldown_outcome_block",
      source: "humanized_discovery",
      preferenceSignalDetected: preferenceSignal.detected,
      chosenReplyMode: preferenceSignal.detected ? preferenceSignal.mode : "generic_service_drilldown",
    };
  }

  const humanized = humanizePreOutcomeReply({
    replyLang: params.replyLang,
    reply: params.reply,
    lastUserText: params.lastUserText,
    previousAssistantText: params.previousAssistantText,
    turnIntent: params.turnIntent,
    branch: "service_drilldown",
    responseSource: params.responseSource,
  });
  return {
    ...humanized,
    preferenceSignalDetected: preferenceSignal.detected,
    chosenReplyMode: preferenceSignal.detected ? preferenceSignal.mode : "generic_service_drilldown",
  };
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
    return q;
  }

  return q;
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
  directAnswerTurn: boolean;
}): Promise<string> {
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
- directAnswerTurn: ${params.directAnswerTurn ? "yes" : "no"}
`;

  const instructions = [
    params.socialWellbeingTurn
      ? "User just gave a social wellbeing reply. Give a warm, human acknowledgment and then ONE domain-grounded narrowing question. Do NOT jump to outcome."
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
    params.directAnswerTurn
      ? "DIRECT_ANSWER_TURN: answer the user's concrete question first from VERIFIED_CONTEXT, then ask one natural follow-up tied to that exact topic. If VERIFIED_CONTEXT contains multiple concrete services or capabilities, mention the main ones together in one natural sentence. Do not say 'based on context', 'I can see', or similar meta wording. Do not ask configured lead questions, do not ask for contact details, and do not pivot into outcome or closing language this turn."
      : "",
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
  let hadPainPointBeforeThisTurn = false;
  let explicitLeadInterestForDebug = false;
  let meaningfulLeadInterestForDebug = false;
  let explicitContactOrDemoForDebug = false;
  let shouldOfferOutcomeNowForDebug = false;
  let humanDiscoveryBridgeBlockForDebug = false;
  let plannerServiceDrilldownActiveForDebug = false;
  let plannerOutcomeAllowedForDebug = false;
  let plannerStepForDebug: ChatTurnPlan["step"] | null = null;
  let plannerConfiguredFlowAllowedForDebug = false;
  let plannerConfiguredPromptAllowedForDebug = false;
  let plannerExactConfiguredOverrideAllowedForDebug = false;
  let plannerContactCaptureAllowedForDebug = false;
  let plannerStructuredPrefillAllowedForDebug = false;
  let outcomePromotionScoreForDebug = 0;
  let outcomePromotionDecisionForDebug = false;
  let outcomePromotionReasonForDebug = "not_evaluated";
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
      console.log("[SMART_REPLY_POLICY_DEBUG]", JSON.stringify(payload));
    } catch (error) {
      console.log("[SMART_REPLY_POLICY_DEBUG]", params.message, { error: String(error) });
    }
  };
  const plannerDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[SMART_REPLY_POLICY_DEBUG]",
        JSON.stringify({
          lastUserText: String(lastUserText || "").slice(0, 260),
          previousAssistantText: String(previousAssistantText || "").slice(0, 260),
          userTurnCount,
          substantiveUserTurnCount,
          explicitLeadInterest: explicitLeadInterestForDebug,
          meaningfulLeadInterest: meaningfulLeadInterestForDebug,
          explicitContactOrDemo: explicitContactOrDemoForDebug,
          configuredQuestionsComplete: false,
          leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
          currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
          awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
          mustAnswerUserQuestionFirst: plannerStepForDebug === "direct_answer_then_discovery",
          serviceDrilldownActive: plannerServiceDrilldownActiveForDebug,
          configuredFlowAllowed: plannerConfiguredFlowAllowedForDebug,
          configuredPromptAllowed: plannerConfiguredPromptAllowedForDebug,
          exactConfiguredOverrideAllowed: plannerExactConfiguredOverrideAllowedForDebug,
          outcomeAllowed: plannerOutcomeAllowedForDebug,
          contactCaptureAllowed: plannerContactCaptureAllowedForDebug,
          structuredPrefillAllowed: plannerStructuredPrefillAllowedForDebug,
          finalReplySource: finalAssistantResponseSource,
          plannerStep: plannerStepForDebug,
          reason: chosenOrchestrationReason,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[SMART_REPLY_POLICY_DEBUG]", message, { error: String(error) });
    }
  };
  const outcomeBridgeDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[SMART_OUTCOME_BRIDGE_DEBUG]",
        JSON.stringify({
          plannerStep: plannerStepForDebug,
          finalReplySource: finalAssistantResponseSource,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[SMART_OUTCOME_BRIDGE_DEBUG]", message, { error: String(error) });
    }
  };
  const outcomeBridgeGuardDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log("[SMART_OUTCOME_BRIDGE_GUARD_DEBUG]", JSON.stringify(extra || { message }));
    } catch (error) {
      console.log("[SMART_OUTCOME_BRIDGE_GUARD_DEBUG]", message, { error: String(error) });
    }
  };
  const configuredBridgeDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[CONFIGURED_BRIDGE_DEBUG]",
        JSON.stringify({
          lastUserText: String(lastUserText || "").slice(0, 260),
          previousAssistantText: String(previousAssistantText || "").slice(0, 260),
          replyLang,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[CONFIGURED_BRIDGE_DEBUG]", message, { error: String(error) });
    }
  };
  const configuredReplyFixDebug = (extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[WORDING_GUARD_DEBUG]",
        JSON.stringify({
          previousUserText: String(lastUserText || "").slice(0, 260),
          ...extra,
        })
      );
    } catch (error) {
      console.log("[WORDING_GUARD_DEBUG]", { error: String(error) });
    }
  };
  const configuredChainDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[CONFIGURED_CHAIN_DEBUG]",
        JSON.stringify({
          lastUserText: String(lastUserText || "").slice(0, 260),
          previousAssistantText: String(previousAssistantText || "").slice(0, 260),
          enabledConfiguredQuestionsCount: Array.isArray(activeLeadQs) ? activeLeadQs.length : 0,
          activeLeadQsLabels: Array.isArray(activeLeadQs) ? activeLeadQs.map((q) => String(q.label || "").trim()) : [],
          currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
          nextConfiguredQuestionId: null,
          nextConfiguredQuestionLabel: null,
          leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
          configuredQuestionsComplete: false,
          contactCaptureAllowed: false,
          branchSelected: chosenOrchestrationBranch,
          finalReplySource: finalAssistantResponseSource,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[CONFIGURED_CHAIN_DEBUG]", message, { error: String(error) });
    }
  };
  const directAnswerDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[DIRECT_ANSWER_DEBUG]",
        JSON.stringify({
          lastUserText: String(lastUserText || "").slice(0, 260),
          turnIntent,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[DIRECT_ANSWER_DEBUG]", message, { error: String(error) });
    }
  };
  const wordingGuardDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log("[WORDING_GUARD_DEBUG]", JSON.stringify({ message, ...extra }));
    } catch (error) {
      console.log("[WORDING_GUARD_DEBUG]", message, { error: String(error) });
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
  const incomingUserTurnCount = Array.isArray(messages) ? messages.filter((m) => m.role === "user").length : 0;
  const incomingTurnHash = buildChatTurnDebugHash(lastUserText, incomingUserTurnCount);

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
    if (overUsageLimit) {
      if (isDev) {
        console.log(
          "[CHAT_429_DEBUG]",
        JSON.stringify({
          source: "route_limit",
          reason: "monthly_usage_limit",
          sessionId,
          widgetId,
          turnHash: incomingTurnHash,
          userTurnCount: incomingUserTurnCount,
          lastUserTextPreview: String(lastUserText || "").slice(0, 160),
          sameTurnAlreadyProcessed: false,
          assistantMessageAlreadyInserted: false,
          persistBranchAlreadyRan: false,
        })
      );
      }
      return NextResponse.json(
        { error: replyLang === "fi" ? "Kuukausittainen viestimäärä on täynnä." : "The monthly message limit has been reached." },
        { status: 429 }
      );
    }
  } catch (error) {
    console.error("Pro validation error:", error);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }

  const rateLimitKey = `${widgetId || "unknown"}:${sessionId || "unknown"}:${getClientIpFromHeaders(req.headers)}`;
  const rateLimit = checkRateLimit({ scope: "chat-public", key: rateLimitKey, limit: 20, windowMs: 60_000 });
  if (!rateLimit.ok) {
    if (isDev) {
      console.log(
        "[CHAT_429_DEBUG]",
        JSON.stringify({
          source: "route_limit",
          reason: "public_chat_rate_limit",
          sessionId,
          widgetId,
          turnHash: incomingTurnHash,
          userTurnCount: incomingUserTurnCount,
          lastUserTextPreview: String(lastUserText || "").slice(0, 160),
          sameTurnAlreadyProcessed: false,
          assistantMessageAlreadyInserted: false,
          persistBranchAlreadyRan: false,
          retryAfterSec: rateLimit.retryAfterSec,
        })
      );
    }
    return NextResponse.json(
      { error: replyLang === "fi" ? "Viestejä tuli nyt vähän liian nopeasti. Kokeile hetken päästä uudelleen." : "Messages came in a bit too fast. Please try again in a moment." },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSec) } }
    );
  }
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
    hadPainPointBeforeThisTurn = Boolean(salesMemory.painPoint);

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
      const structuredPrefillAllowedEarly =
        Boolean(salesMemory.currentLeadQuestionId) ||
        Boolean(salesMemory.awaitingLeadContactCapture);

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

        let nowComplete = hadValidConfiguredCompletionBeforeThisTurn;
        let nextConfiguredQuestionId: string | null = null;
        let nextConfiguredQuestionLabel: string | null = null;
        let structuredPrefillAppliedCount = 0;
        const shouldRunStructuredPrefill = structuredPrefillAllowedEarly || storedValidConfiguredAnswerThisTurn;

        if (shouldRunStructuredPrefill) {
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
          nowComplete = prefillResult.completed;
          nextConfiguredQuestionId = prefillResult.nextState.nextQuestion?.id ?? null;
          nextConfiguredQuestionLabel = prefillResult.nextState.nextQuestion?.label ?? null;
          structuredPrefillAppliedCount = prefillResult.applied.length;
          if (structuredPrefillAppliedCount > 0) {
            configuredChainDebug("structured prefill advanced configured chain", {
              nextConfiguredQuestionId,
              nextConfiguredQuestionLabel,
              configuredQuestionsComplete: nowComplete,
              contactCaptureAllowed: nowComplete && !nextConfiguredQuestionId,
              structuredPrefillAppliedCount,
            });
          }
        }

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
            nextConfiguredQuestionId,
            nextConfiguredQuestionLabel,
            structuredPrefillAllowedEarly: shouldRunStructuredPrefill,
            structuredPrefillAppliedCount,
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
              finalAssistantResponseSource = "correction";
            } else {
              presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
              finalAssistantResponseSource = "correction";
            }
          } catch (error) {
            console.error("Lead email correction update failed:", error);
            presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
            finalAssistantResponseSource = "correction";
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
  const nextConfiguredQuestionForChain = configuredQuestionState.nextQuestion;
  const enabledConfiguredQuestionsCount = activeLeadQs.length;
  const configuredQuestionsComplete = !nextConfiguredQuestionForChain;
  const contactCaptureAllowedByChain = configuredQuestionsComplete && !nextConfiguredQuestionForChain;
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
      pendingDiscoveryFollowUpKind: salesMemory.pendingDiscoveryFollowUpKind ?? null,
      pendingDiscoveryFollowUpAskedAtTurn: salesMemory.pendingDiscoveryFollowUpAskedAtTurn ?? null,
      pendingDiscoveryFollowUpAnsweredAtTurn: salesMemory.pendingDiscoveryFollowUpAnsweredAtTurn ?? null,
      serviceDrilldownTopic: salesMemory.serviceDrilldownTopic ?? null,
      serviceDrilldownStartedAtTurn: salesMemory.serviceDrilldownStartedAtTurn ?? null,
      serviceDrilldownTurns: salesMemory.serviceDrilldownTurns ?? null,
      serviceDrilldownAnsweredOnce: salesMemory.serviceDrilldownAnsweredOnce ?? null,
      currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
      leadQuestionAnswers: salesMemory.leadQuestionAnswers || {},
      leadQuestionsAsked: Array.isArray(salesMemory.leadQuestionsAsked) ? salesMemory.leadQuestionsAsked : [],
      leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
      leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
      leadQuestionFlowCompleted: Boolean(salesMemory.leadQuestionFlowCompleted),
      awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
      configuredQuestionsComplete,
      outcomeAskedAtTurn: salesMemory.outcomeAskedAtTurn ?? null,
      outcomeAcceptedAtTurn: salesMemory.outcomeAcceptedAtTurn ?? null,
      outcomeDeclinedAtTurn: salesMemory.outcomeDeclinedAtTurn ?? null,
      chosenBranch: chosenOrchestrationBranch,
      reason: chosenOrchestrationReason,
      responseSource: finalAssistantResponseSource,
      serviceDrilldownActive: plannerServiceDrilldownActiveForDebug,
      outcomeAllowed: plannerOutcomeAllowedForDebug,
      ...extra,
    };
  };

  configuredChainDebug("authoritative configured chain state", {
    enabledConfiguredQuestionsCount,
    nextConfiguredQuestionId: nextConfiguredQuestionForChain?.id ?? null,
    nextConfiguredQuestionLabel: nextConfiguredQuestionForChain?.label ?? null,
    configuredQuestionsComplete,
    contactCaptureAllowed: contactCaptureAllowedByChain,
    branchSelected: chosenOrchestrationBranch,
  });

  const humanDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[SMART_HUMAN_DEBUG]",
        JSON.stringify({
          ...debugLeadState(extra),
          message,
          explicitLeadInterest: explicitLeadInterestForDebug,
          meaningfulLeadInterest: meaningfulLeadInterestForDebug,
          explicitContactOrDemo: explicitContactOrDemoForDebug,
          shouldOfferOutcomeNow: shouldOfferOutcomeNowForDebug,
          humanDiscoveryBridgeBlock: humanDiscoveryBridgeBlockForDebug,
          finalReplySource: finalAssistantResponseSource,
        })
      );
    } catch (error) {
      console.log("[SMART_HUMAN_DEBUG]", message, { error: String(error) });
    }
  };
  const preferenceDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[SMART_PREFERENCE_DEBUG]",
        JSON.stringify({
          lastUserText: String(lastUserText || "").slice(0, 260),
          plannerStep: plannerStepForDebug,
          finalReplySource: finalAssistantResponseSource,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[SMART_PREFERENCE_DEBUG]", message, { error: String(error) });
    }
  };
  const outcomePromotionDebug = (message: string, extra?: Record<string, unknown>) => {
    if (!isDev) return;
    try {
      console.log(
        "[SMART_OUTCOME_PROMOTION_DEBUG]",
        JSON.stringify({
          userTurnCount,
          substantiveUserTurnCount,
          discoveryEngaged: Boolean(salesMemory.discoveryEngaged),
          concreteFitDepth: salesMemory.concreteFitDepth ?? 0,
          meaningfulLeadInterest: meaningfulLeadInterestForDebug,
          explicitLeadInterest: explicitLeadInterestForDebug,
          explicitContactOrDemo: explicitContactOrDemoForDebug,
          computedReadinessScore: outcomePromotionScoreForDebug,
          promotionDecision: outcomePromotionDecisionForDebug,
          plannerStep: plannerStepForDebug,
          reason: outcomePromotionReasonForDebug,
          ...extra,
        })
      );
    } catch (error) {
      console.log("[SMART_OUTCOME_PROMOTION_DEBUG]", message, { error: String(error) });
    }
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
    finalAssistantResponseSource = "post_lead";
  }

  userTurnCount = Array.isArray(messages) ? messages.filter((m) => m.role === "user").length : 0;
  substantiveUserTurnCount = countSubstantiveUserTurns(messages);
  const explicitLeadInterest = userShowsExplicitLeadFlowInterest(lastUserText);
  const meaningfulLeadInterest =
    !isNeutralAcknowledgmentOnly(lastUserText) && userShowsMeaningfulLeadInterest(lastUserText);
  const explicitContactOrDemo = explicitContactOrDemoRequest(lastUserText);
  explicitLeadInterestForDebug = explicitLeadInterest;
  meaningfulLeadInterestForDebug = meaningfulLeadInterest;
  explicitContactOrDemoForDebug = explicitContactOrDemo;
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
  const configuredFlowAlreadyActive =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !Boolean(salesMemory.leadQuestionFlowPaused) &&
    (Boolean(salesMemory.currentLeadQuestionId) ||
      Boolean(salesMemory.leadQuestionFlowUnlocked) ||
      Boolean(salesMemory.awaitingLeadContactCapture) ||
      (Array.isArray(salesMemory.leadQuestionsAsked) && salesMemory.leadQuestionsAsked.length > 0) ||
      Object.keys(salesMemory.leadQuestionAnswers || {}).length > 0);
  const pendingDiscoveryFollowUpRecentlyAsked =
    typeof salesMemory.pendingDiscoveryFollowUpAskedAtTurn === "number" &&
    userTurnCount === salesMemory.pendingDiscoveryFollowUpAskedAtTurn + 1;
  const pendingDiscoveryFollowUpMatched =
    pendingDiscoveryFollowUpRecentlyAsked &&
    userReplyMatchesPendingDiscoveryFollowUp({
      kind: salesMemory.pendingDiscoveryFollowUpKind,
      lastUserText,
    });
  const explicitLeadSignalOverridesFollowUpBlock =
    pendingDiscoveryFollowUpMatched && (explicitLeadInterest || meaningfulLeadInterest || explicitContactOrDemo);
  const pendingDiscoveryFollowUpBlocksOutcome =
    pendingDiscoveryFollowUpMatched &&
    salesMemory.pendingDiscoveryFollowUpKind !== "need" &&
    !explicitLeadSignalOverridesFollowUpBlock &&
    !configuredFlowAlreadyActive;

  if (pendingDiscoveryFollowUpMatched) {
    salesMemory = {
      ...salesMemory,
      pendingDiscoveryFollowUpAnsweredAtTurn: userTurnCount,
    } as RouteSalesMemory;
    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:pending-follow-up-matched",
      message: "structured reply matched to pending follow-up",
      data: debugLeadState({
        branch: "pending_follow_up_matched",
        reason: salesMemory.pendingDiscoveryFollowUpKind || "unknown",
      }),
    });
  }

  if (configuredFlowAlreadyActive && salesMemory.pendingDiscoveryFollowUpKind) {
    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:pending-follow-up-configured-skip",
      message: "configured flow active, follow-up block skipped",
      data: debugLeadState({
        branch: "configured_flow_active",
        reason: "configured_flow_already_active",
      }),
    });
  } else if (explicitLeadSignalOverridesFollowUpBlock) {
    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:pending-follow-up-explicit-override",
      message: "explicit lead signal overrides follow-up block",
      data: debugLeadState({
        branch: "pending_follow_up_override",
        reason: "explicit_lead_signal",
      }),
    });
  } else if (pendingDiscoveryFollowUpBlocksOutcome) {
    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:pending-follow-up-block",
      message: "outcome blocked because follow-up just answered",
      data: debugLeadState({
        branch: "pending_follow_up_block",
        reason: salesMemory.pendingDiscoveryFollowUpKind || "pending_follow_up_just_answered",
      }),
    });
  }

  const directAnswerDecision = detectAuthoritativeDirectAnswerTurn({
    lastMessageRole: lastMessage?.role,
    lastUserText,
    context,
    turnIntent,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
    noiseUserMessage,
    greetingModeActive,
    userCorrectionActive,
    confusionRecoveryActive,
    explicitLeadInterest,
    explicitContactOrDemo,
    storedValidConfiguredAnswerThisTurn,
  });
  const directAnswerFirstNeeded = directAnswerDecision.active;
  const directAnswerFirstActive = directAnswerFirstNeeded && !storedValidConfiguredAnswerThisTurn;
  directAnswerDebug("direct_question_turn_detected", {
    active: directAnswerFirstActive,
    reason: directAnswerDecision.reason,
  });

  if (directAnswerFirstActive) {
    outcomeDebug({
      hypothesisId: "H_DIRECT_ANSWER",
      location: "app/api/chat/public/route.ts:direct-answer-first",
      message: "direct-answer-first activated",
      data: debugLeadState({ branch: "direct_answer_first" }),
    });
    humanDebug("direct answer first active", {
      branch: "direct_answer_first",
      reason: "direct_answer_first",
    });
    directAnswerDebug("direct_question_turn_selected", {
      plannerStep: "direct_answer_then_discovery",
      finalReplySource: "direct_answer_humanized",
      blocked: ["configured_flow", "outcome", "contact_capture"],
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
  const urgencyOrTimelineSignalNow = hasTimingSignal(lastUserText);
  const preferenceSignalNow = isPreferenceShapingSignal(lastUserText).detected;
  const locationOnlySignal =
    hasLocationSignal(lastUserText) &&
    !/[?？]/.test(lastUserText) &&
    !userDescribesProblemStateNow &&
    !urgencyOrTimelineSignalNow &&
    !explicitLeadInterest &&
    !meaningfulLeadInterest &&
    !explicitContactOrDemo &&
    !acceptedPreviousOutcomeOffer &&
    !storedValidConfiguredAnswerThisTurn;
  const neutralAckOnlySignal =
    isNeutralAcknowledgmentOnly(lastUserText) ||
    isWeakAffirmativeOnly(lastUserText);
  const newBusinessDetailThisTurn =
    urgencyOrTimelineSignalNow ||
    (hasLocationSignal(lastUserText) && !userDescribesProblemStateNow) ||
    ["pricing", "features", "how_it_works", "comparison", "objection"].includes(turnIntent);
  const countsTowardDiscoveryReadiness =
    !userCorrectionActive &&
    !confusionRecoveryActive &&
    !greetingModeActive &&
    !socialWellbeingTurn &&
    !noiseUserMessage &&
    lastUserText.trim().length >= 12;
  const projectedDiscoveryEngaged = Boolean(salesMemory.discoveryEngaged) || countsTowardDiscoveryReadiness;
  const projectedConcreteFitDepth = Math.min(
    20,
    (salesMemory.concreteFitDepth ?? 0) + (countsTowardDiscoveryReadiness ? 1 : 0)
  );
  const humanDiscoveryBridgeDecision = shouldRequireHumanDiscoveryBridge({
    lastUserText,
    hadPainPointBeforeThisTurn,
    explicitLeadInterest,
    meaningfulLeadInterest,
    explicitContactOrDemo,
    acceptedPreviousOutcomeOffer,
    configuredFlowAlreadyActive,
    currentLeadQuestionId: Boolean(salesMemory.currentLeadQuestionId),
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
    storedValidConfiguredAnswerThisTurn,
  });
  const humanDiscoveryBridgeBlock = humanDiscoveryBridgeDecision.required;
  humanDiscoveryBridgeBlockForDebug = humanDiscoveryBridgeBlock;
  if (humanDiscoveryBridgeBlock) {
    humanDebug("outcome blocked because single pain signal needs bridge", {
      branch: "discovery",
      reason: humanDiscoveryBridgeDecision.reason,
    });
  }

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
    pendingDiscoveryFollowUpBlocksOutcome,
    leadCaptured: Boolean(salesMemory.leadCaptured),
  });
  const serviceDrilldownPreDecision = shouldStayInServiceDrilldown({
    lastUserText,
    previousAssistantText,
    userTurnCount,
    substantiveUserTurnCount,
    explicitLeadInterest,
    meaningfulLeadInterest,
    explicitContactOrDemo,
    greetingModeActive,
    pureInfoModeActive,
    socialWellbeingTurn,
    userCorrectionActive,
    confusionRecoveryActive,
    postLeadReplyReady: false,
    correctionReplyReady: false,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    validContactDetected: false,
    canPersistContactNow: false,
    directAnswerFirstActive,
    configuredFlowActive: configuredFlowAlreadyActive,
    configuredQuestionsComplete,
    shouldAskContactCaptureNow: false,
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
    leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
    currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
    nextConfiguredQuestionId: configuredQuestionState.nextQuestion?.id ?? null,
    nextConfiguredQuestionLabel: configuredQuestionState.nextQuestion?.label ?? null,
    shouldOfferOutcomeNow: false,
    pendingDiscoveryFollowUpBlocksOutcome,
    humanDiscoveryBridgeBlock,
    acceptedPreviousOutcomeOffer,
    hasRealBusinessSignal: hasRealBusinessSignalNow,
    userDescribesProblemState: userDescribesProblemStateNow,
    urgencyOrTimingSignal: urgencyOrTimelineSignalNow,
    concreteFitDepth: projectedConcreteFitDepth,
    preferenceSignal: preferenceSignalNow,
    discoveryEngaged: projectedDiscoveryEngaged,
    storedValidConfiguredAnswerThisTurn,
    serviceDrilldownTopic: salesMemory.serviceDrilldownTopic ?? null,
    serviceDrilldownStartedAtTurn: salesMemory.serviceDrilldownStartedAtTurn ?? null,
    serviceDrilldownTurns: salesMemory.serviceDrilldownTurns ?? null,
    serviceDrilldownAnsweredOnce: salesMemory.serviceDrilldownAnsweredOnce ?? null,
    locationOnlySignal: false,
    serviceSubtopicOnlySignal: false,
    firstProblemSignal: false,
  });
  const serviceSubtopicOnlySignal =
    serviceDrilldownPreDecision.active &&
    !explicitLeadInterest &&
    !meaningfulLeadInterest &&
    !explicitContactOrDemo &&
    !acceptedPreviousOutcomeOffer &&
    !storedValidConfiguredAnswerThisTurn &&
    !userDescribesProblemStateNow &&
    !urgencyOrTimelineSignalNow &&
    !preferenceSignalNow;
  const firstProblemSignal =
    userDescribesProblemStateNow &&
    !hadPainPointBeforeThisTurn &&
    !explicitLeadInterest &&
    !meaningfulLeadInterest &&
    !explicitContactOrDemo &&
    !acceptedPreviousOutcomeOffer &&
    substantiveUserTurnCount < 3;
  const projectedServiceDrilldownTurns = serviceDrilldownPreDecision.active
    ? Math.min(4, (salesMemory.serviceDrilldownTurns ?? 0) + 1)
    : salesMemory.serviceDrilldownTurns ?? 0;
  const outcomePromotionDecision = computeOutcomeReadinessScore({
    userTurnCount,
    substantiveUserTurnCount,
    concreteFitDepth: projectedConcreteFitDepth,
    discoveryEngaged: projectedDiscoveryEngaged,
    meaningfulLeadInterest,
    explicitLeadInterest,
    explicitContactOrDemo,
    acceptedPreviousOutcomeOffer,
    urgencyOrTimingSignal: urgencyOrTimelineSignalNow,
    problemSignal: userDescribesProblemStateNow,
    preferenceSignal: preferenceSignalNow,
    serviceDrilldownActive: serviceDrilldownPreDecision.active,
    serviceDrilldownTurns: projectedServiceDrilldownTurns,
    greetingModeActive,
    pureInfoModeActive,
    socialWellbeingTurn,
    directAnswerFirstActive,
    pendingDiscoveryFollowUpBlocksOutcome,
    humanDiscoveryBridgeBlock,
    locationOnlySignal,
    serviceSubtopicOnlySignal,
    firstProblemSignal,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
  });
  outcomePromotionScoreForDebug = outcomePromotionDecision.score;
  outcomePromotionDecisionForDebug = outcomePromotionDecision.ready;
  outcomePromotionReasonForDebug = outcomePromotionDecision.reason;
  outcomePromotionDebug("outcome promotion evaluated", {
    discoveryEngaged: projectedDiscoveryEngaged,
    concreteFitDepth: projectedConcreteFitDepth,
    urgencySignal: urgencyOrTimelineSignalNow,
    problemSignal: userDescribesProblemStateNow,
    preferenceSignal: preferenceSignalNow,
    serviceDrilldownActive: serviceDrilldownPreDecision.active,
    serviceDrilldownTurns: projectedServiceDrilldownTurns,
    computedReadinessScore: outcomePromotionDecision.score,
    promotionDecision: outcomePromotionDecision.ready,
    reason: outcomePromotionDecision.reason,
  });
  const strictOutcomeEligibilityMet =
    acceptedPreviousOutcomeOffer ||
    explicitLeadInterest ||
    explicitContactOrDemo ||
    configuredFlowAlreadyActive ||
    outcomePromotionDecision.ready ||
    (!neutralAckOnlySignal &&
      smartOutcomeDecision.allow &&
      (!serviceDrilldownPreDecision.active || outcomePromotionDecision.ready) &&
      !humanDiscoveryBridgeBlock &&
      (substantiveUserTurnCount >= 3 ||
        (hadPainPointBeforeThisTurn && newBusinessDetailThisTurn) ||
        urgencyOrTimelineSignalNow ||
        meaningfulLeadInterest));
  const shouldOfferOutcomeNow = strictOutcomeEligibilityMet;
  shouldOfferOutcomeNowForDebug = shouldOfferOutcomeNow;

  const businessProgressSignal =
    outcomeReadiness.ready &&
    !socialWellbeingTurn &&
    (substantiveUserTurnCount >= 2 || Boolean(salesMemory.discoveryEngaged) || shouldOfferOutcomeAfterOpeningNow);
  const multiTurnReadinessSignal =
    substantiveUserTurnCount >= 3 && (projectedDiscoveryEngaged || meaningfulLeadInterest || outcomePromotionDecision.ready);

  const shouldUnlockLeadFlow =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !directAnswerFirstActive &&
    !pendingDiscoveryFollowUpBlocksOutcome &&
    !neutralAckOnlySignal &&
    (!serviceDrilldownPreDecision.active || outcomePromotionDecision.ready) &&
    !humanDiscoveryBridgeBlock &&
    !socialWellbeingTurn &&
    (outcomeReadiness.ready || acceptedPreviousOutcomeOffer || multiTurnReadinessSignal || outcomePromotionDecision.ready) &&
    (
      explicitLeadInterest ||
      explicitContactOrDemo ||
      acceptedPreviousOutcomeOffer ||
      multiTurnReadinessSignal ||
      outcomePromotionDecision.ready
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
      outcomePromotionScore: outcomePromotionDecision.score,
      outcomePromotionDecision: outcomePromotionDecision.ready,
      outcomePromotionReason: outcomePromotionDecision.reason,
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

  const canPersistContactNow =
    lastMessage?.role === "user" &&
    salesOutcomeConfig.enabled &&
    salesOutcomeConfig.mode === "lead" &&
    !salesMemory.leadCaptured &&
    (canCaptureLeadEmail || Boolean(salesMemory.awaitingLeadContactCapture) || previousAssistantAskedContactCapture(previousAssistantText));
  const captureEmail = userEmailCandidate && isValidEmail(userEmailCandidate) ? userEmailCandidate : null;
  const capturePhone = !captureEmail && userPhoneCandidate && isValidPhone(userPhoneCandidate) ? userPhoneCandidate : null;
  const contactToCapture = captureEmail || (capturePhone ? `${capturePhone.replace(/[\s\-().]/g, "")}@phone.lead` : null);
  const validContactDetected = Boolean(contactToCapture);
  const shouldAskContactCaptureNowCandidate =
    lastMessage?.role === "user" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    contactCaptureAllowedByChain &&
    !directAnswerFirstActive &&
    !hasContactInfoInCurrentUserMessage &&
    !userCorrectionActive &&
    !confusionRecoveryActive &&
    !presetAssistantReply &&
    !leadPersistAttemptedThisTurn;

  const configuredFlowInProgressCandidate =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !Boolean(salesMemory.leadQuestionFlowPaused) &&
    (shouldAskContactCaptureNowCandidate ||
      Boolean(salesMemory.currentLeadQuestionId) ||
      Boolean(salesMemory.awaitingLeadContactCapture) ||
      acceptedPreviousOutcomeOffer ||
      explicitLeadInterest ||
      explicitContactOrDemo ||
      outcomePromotionDecision.ready ||
      (Boolean(salesMemory.leadQuestionFlowUnlocked) && multiTurnReadinessSignal) ||
      storedValidConfiguredAnswerThisTurn ||
      (Array.isArray(salesMemory.leadQuestionsAsked) && salesMemory.leadQuestionsAsked.length > 0) ||
      Object.keys(salesMemory.leadQuestionAnswers || {}).length > 0);
  const postLeadReplyReady = Boolean(presetAssistantReply) && finalAssistantResponseSource === "post_lead";
  const correctionReplyReady = Boolean(presetAssistantReply) && finalAssistantResponseSource === "correction";

  const plannerDecision = planChatTurn({
    lastUserText,
    previousAssistantText,
    userTurnCount,
    substantiveUserTurnCount,
    concreteFitDepth: projectedConcreteFitDepth,
    explicitLeadInterest,
    meaningfulLeadInterest,
    explicitContactOrDemo,
    greetingModeActive,
    pureInfoModeActive,
    socialWellbeingTurn,
    userCorrectionActive,
    confusionRecoveryActive,
    postLeadReplyReady,
    correctionReplyReady,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    validContactDetected,
    canPersistContactNow,
    directAnswerFirstActive,
    configuredFlowActive: configuredFlowInProgressCandidate,
    configuredQuestionsComplete,
    shouldAskContactCaptureNow: shouldAskContactCaptureNowCandidate,
    awaitingLeadContactCapture: Boolean(salesMemory.awaitingLeadContactCapture),
    leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
    currentLeadQuestionId: salesMemory.currentLeadQuestionId ?? null,
    nextConfiguredQuestionId: nextConfiguredQuestionForChain?.id ?? null,
    nextConfiguredQuestionLabel: nextConfiguredQuestionForChain?.label ?? null,
    shouldOfferOutcomeNow,
    pendingDiscoveryFollowUpBlocksOutcome,
    humanDiscoveryBridgeBlock,
    acceptedPreviousOutcomeOffer,
    hasRealBusinessSignal: hasRealBusinessSignalNow,
    userDescribesProblemState: userDescribesProblemStateNow,
    urgencyOrTimingSignal: urgencyOrTimelineSignalNow,
    preferenceSignal: preferenceSignalNow,
    discoveryEngaged: Boolean(salesMemory.discoveryEngaged),
    storedValidConfiguredAnswerThisTurn,
    serviceDrilldownTopic: salesMemory.serviceDrilldownTopic ?? null,
    serviceDrilldownStartedAtTurn: salesMemory.serviceDrilldownStartedAtTurn ?? null,
    serviceDrilldownTurns: salesMemory.serviceDrilldownTurns ?? null,
    serviceDrilldownAnsweredOnce: salesMemory.serviceDrilldownAnsweredOnce ?? null,
    locationOnlySignal,
    serviceSubtopicOnlySignal,
    firstProblemSignal,
  });

  plannerServiceDrilldownActiveForDebug = plannerDecision.serviceDrilldownActive;
  plannerOutcomeAllowedForDebug = plannerDecision.outcomeAllowed;
  plannerStepForDebug = plannerDecision.step;
  plannerConfiguredFlowAllowedForDebug = plannerDecision.configuredFlowAllowed;
  plannerConfiguredPromptAllowedForDebug = plannerDecision.configuredPromptAllowed;
  plannerExactConfiguredOverrideAllowedForDebug = plannerDecision.exactConfiguredOverrideAllowed;
  plannerContactCaptureAllowedForDebug = plannerDecision.contactCaptureAllowed;
  plannerStructuredPrefillAllowedForDebug = plannerDecision.structuredPrefillAllowed;
  outcomePromotionDebug("outcome promotion final decision", {
    discoveryEngaged: projectedDiscoveryEngaged,
    concreteFitDepth: projectedConcreteFitDepth,
    urgencySignal: urgencyOrTimelineSignalNow,
    problemSignal: userDescribesProblemStateNow,
    preferenceSignal: preferenceSignalNow,
    serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
    serviceDrilldownTurns: projectedServiceDrilldownTurns,
    computedReadinessScore: outcomePromotionDecision.score,
    promotionDecision: outcomePromotionDecision.ready,
    plannerStep: plannerDecision.step,
    reason: outcomePromotionDecision.reason,
  });

  plannerDebug("planner input snapshot", {
    configuredQuestionsComplete,
    mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
    configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
    configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
    exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
    serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
    outcomeAllowed: plannerDecision.outcomeAllowed,
    contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
    structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
    finalReplySource: plannerDecision.finalReplySource,
    plannerStep: plannerDecision.step,
    reason: plannerDecision.reason,
  });
  plannerDebug("planner selected step", {
    configuredQuestionsComplete,
    mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
    configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
    configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
    exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
    serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
    outcomeAllowed: plannerDecision.outcomeAllowed,
    contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
    structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
    finalReplySource: plannerDecision.finalReplySource,
    plannerStep: plannerDecision.step,
    reason: plannerDecision.reason,
  });
  const bridgeAllowed =
    plannerDecision.turnType === "configured_flow" &&
    plannerDecision.configuredFlowAllowed &&
    plannerDecision.exactConfiguredOverrideAllowed &&
    !plannerDecision.mustAnswerUserQuestionFirst &&
    !plannerDecision.serviceDrilldownActive &&
    !directAnswerFirstActive;
  const authoritativeDirectAnswerTurn =
    plannerDecision.turnType === "direct_answer" && plannerDecision.mustAnswerUserQuestionFirst;

  outcomeBridgeGuardDebug("outcome bridge guard decision", {
    plannerStep: plannerDecision.step,
    directAnswerFirstActive,
    serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
    configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
    outcomeAllowed: plannerDecision.outcomeAllowed,
    bridgeAllowed,
    reason: bridgeAllowed ? "configured_transition_turn" : "bridge_disallowed_by_turn_policy",
    finalReplySource: finalAssistantResponseSource,
  });
  if (!plannerDecision.structuredPrefillAllowed) {
    plannerDebug("structuredPrefillAllowed false", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
  }

  if (plannerDecision.step === "persist_contact_now") {
    plannerDebug("persist_contact_now selected", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
  } else if (plannerDecision.step === "configured_flow" || plannerDecision.step === "contact_capture") {
    plannerDebug(plannerDecision.step === "contact_capture" ? "contact_capture selected" : "configured_flow selected", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
  } else if (plannerDecision.mustAnswerUserQuestionFirst) {
    plannerDebug("direct_answer_then_discovery selected", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
    plannerDebug("outcome blocked because direct_answer_then_discovery", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
  }

  if (plannerDecision.serviceDrilldownActive) {
    plannerDebug("service_drilldown selected", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
    plannerDebug("outcome blocked because service drilldown", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
    plannerDebug("configured blocked because service drilldown", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
    plannerDebug("configuredPromptAllowed false", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
    plannerDebug("exactConfiguredOverrideAllowed false", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
    });
  } else if (humanDiscoveryBridgeBlock) {
    plannerDebug("outcome blocked because single pain signal", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: humanDiscoveryBridgeDecision.reason,
    });
  }

  // EARLY LEAD CAPTURE PERSIST — never let model override this path.
  if (plannerDecision.turnType === "persist_contact_now" && canPersistContactNow && contactToCapture) {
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
    plannerDebug("before persistChatLead", {
      configuredQuestionsComplete,
      mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
      exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
      structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
      finalReplySource: plannerDecision.finalReplySource,
      plannerStep: plannerDecision.step,
      reason: plannerDecision.reason,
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
      plannerDebug("after persistChatLead", {
        configuredQuestionsComplete,
        mustAnswerUserQuestionFirst: plannerDecision.mustAnswerUserQuestionFirst,
        configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
        configuredPromptAllowed: plannerDecision.configuredPromptAllowed,
        exactConfiguredOverrideAllowed: plannerDecision.exactConfiguredOverrideAllowed,
        serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
        outcomeAllowed: plannerDecision.outcomeAllowed,
        contactCaptureAllowed: plannerDecision.contactCaptureAllowed,
        structuredPrefillAllowed: plannerDecision.structuredPrefillAllowed,
        finalReplySource: plannerDecision.finalReplySource,
        plannerStep: plannerDecision.step,
        reason: leadResult.ok ? "persist_ok" : "persist_non_ok",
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
          finalReply = sanitizeFinalAssistantReply(finalReply);
          finalAssistantResponseSource = "terminal_lead_reply";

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

  if (
    plannerDecision.turnType === "contact_capture" &&
    plannerDecision.contactCaptureAllowed &&
    contactCaptureAllowedByChain &&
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
    configuredChainDebug("contact capture allowed after configured chain completion", {
      enabledConfiguredQuestionsCount,
      nextConfiguredQuestionId: null,
      nextConfiguredQuestionLabel: null,
      configuredQuestionsComplete,
      contactCaptureAllowed: contactCaptureAllowedByChain,
      branchSelected: "contact_capture",
      finalReplySource: finalAssistantResponseSource,
    });
  } else if (plannerDecision.turnType === "contact_capture" && plannerDecision.contactCaptureAllowed && !contactCaptureAllowedByChain) {
    configuredChainDebug("contact capture blocked because configured chain still has next question", {
      enabledConfiguredQuestionsCount,
      nextConfiguredQuestionId: nextConfiguredQuestionForChain?.id ?? null,
      nextConfiguredQuestionLabel: nextConfiguredQuestionForChain?.label ?? null,
      configuredQuestionsComplete,
      contactCaptureAllowed: contactCaptureAllowedByChain,
      branchSelected: "configured_flow",
      finalReplySource: finalAssistantResponseSource,
    });
  }

  const configuredFlowInProgress = plannerDecision.configuredFlowAllowed;
  const authoritativeTurnType = plannerDecision.turnType;
  const turnOrchestrationBranch: TurnOrchestrationBranch =
    authoritativeTurnType === "persist_contact_now"
      ? "terminal_lead_capture"
      : authoritativeTurnType === "configured_flow" || authoritativeTurnType === "contact_capture"
      ? "configured_flow"
      : authoritativeTurnType === "direct_answer"
      ? "direct_answer_first"
      : authoritativeTurnType === "clarification"
      ? "clarification"
      : authoritativeTurnType === "greeting"
      ? "greeting"
      : plannerDecision.step === "service_drilldown"
      ? "service_drilldown"
      : "discovery";
  chosenOrchestrationBranch = turnOrchestrationBranch;
  chosenOrchestrationReason = plannerDecision.reason;
  outcomeDebug({
    hypothesisId: "H_BRANCH",
    location: "app/api/chat/public/route.ts:turn-branch-chosen",
    message: "final branch chosen",
    data: debugLeadState({
      branch: turnOrchestrationBranch,
      reason: chosenOrchestrationReason,
    }),
  });
  if (configuredFlowInProgress) {
    outcomeDebug({
      hypothesisId: "H_CONFIGURED_FLOW",
      location: "app/api/chat/public/route.ts:configured-flow-active",
      message: "configured flow active",
      data: debugLeadState({ branch: "configured_flow_active" }),
    });
    humanDebug("configured flow active so human bridge skipped", {
      branch: "configured_flow_active",
      reason: "configured_flow_active",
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

  if (!presetAssistantReply && authoritativeTurnType === "greeting" && !salesMemory.leadCaptured) {
    presetAssistantReply = buildDeterministicGreetingReply(replyLang);
    finalAssistantResponseSource = "greeting_preset";
  }

  if (!presetAssistantReply && authoritativeTurnType === "clarification" && !salesMemory.leadCaptured) {
    presetAssistantReply = buildDeterministicClarificationReply({
      replyLang,
      previousAssistantText,
    });
    finalAssistantResponseSource = "clarification_preset";
  }

  if (!presetAssistantReply && deterministicNeedAfterLocation && turnOrchestrationBranch === "discovery") {
    presetAssistantReply = buildDeterministicNeedAfterLocationReply(replyLang);
    finalAssistantResponseSource = "need_after_location";
  }

  if (!presetAssistantReply && humanDiscoveryBridgeBlock && turnOrchestrationBranch === "discovery") {
    presetAssistantReply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      lastUserText,
      previousAssistantText,
    });
    finalAssistantResponseSource = "human_bridge_seed";
    humanDebug("human discovery bridge selected", {
      branch: "discovery",
      reason: humanDiscoveryBridgeDecision.reason,
    });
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
    authoritativeTurnType === "configured_flow" &&
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured
  ) {
    const nextConfiguredState = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory);
    const nextConfiguredQuestion = nextConfiguredState.nextQuestion;
    const contactCaptureAllowedForSelection = mustAskContactCaptureNow && !nextConfiguredQuestion;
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
      authoritativeTurnType === "configured_flow" &&
      noConfiguredAnswersYet &&
      !Boolean(salesMemory.currentLeadQuestionId) &&
      !Boolean(salesMemory.leadQuestionFlowPaused);
    const deterministicQuestionAllowed =
      plannerDecision.configuredFlowAllowed &&
      plannerDecision.shouldUseConfiguredQuestion &&
      !Boolean(salesMemory.leadQuestionFlowPaused) &&
      !contactCaptureAllowedForSelection &&
      !userCorrectionActive &&
      !confusionRecoveryActive &&
      !hasContactInfoInCurrentUserMessage &&
      !directAnswerFirstActive &&
      !pendingDiscoveryFollowUpBlocksOutcome;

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
    configuredChainDebug("configured chain branch evaluation", {
      enabledConfiguredQuestionsCount,
      nextConfiguredQuestionId: nextConfiguredQuestion?.id ?? null,
      nextConfiguredQuestionLabel: nextConfiguredQuestion?.label ?? null,
      configuredQuestionsComplete: !nextConfiguredQuestion,
      contactCaptureAllowed: contactCaptureAllowedForSelection,
      branchSelected: turnOrchestrationBranch,
      finalReplySource: finalAssistantResponseSource,
    });

    if (deterministicQuestionAllowed && nextConfiguredQuestion && bridgeAllowed) {
      const outcomeBridgeReply = buildConfiguredQuestionChainReply({
        replyLang,
        questionLabel: nextConfiguredQuestion.label,
        lastUserText,
        previousAssistantText,
      });
      presetAssistantReply = outcomeBridgeReply.reply;
      askedConfiguredQuestionIdThisTurn = nextConfiguredQuestion.id;
      finalAssistantResponseSource = "exact_configured_question";
      configuredBridgeDebug("configured bridge selected", {
        inferredIntent: outcomeBridgeReply.intent,
        inferredReason: outcomeBridgeReply.reason,
        genericRejected: outcomeBridgeReply.genericRejected,
        chosenBridgeSentence: outcomeBridgeReply.bridgeSentence,
        exactConfiguredLabel: nextConfiguredQuestion.label,
        finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
        fallbackUsed: outcomeBridgeReply.fallbackUsed,
      });
      configuredReplyFixDebug({
        configuredQuestionId: nextConfiguredQuestion.id,
        configuredQuestionLabel: nextConfiguredQuestion.label,
        builtBridgeSentence: outcomeBridgeReply.bridgeSentence,
        finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
      });
      outcomeBridgeDebug("configured question bridge selected", {
        plannerStep: plannerDecision.step,
        exactConfiguredQuestionLabel: nextConfiguredQuestion.label,
        bridgeMode: outcomeBridgeReply.intent,
        bridgeReason: outcomeBridgeReply.reason,
        fallbackUsed: outcomeBridgeReply.fallbackUsed,
        finalReplySource: finalAssistantResponseSource,
      });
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
      outcomeBridgeGuardDebug("bridge allowed for deterministic configured selection", {
        plannerStep: plannerDecision.step,
        directAnswerFirstActive,
        serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
        configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
        outcomeAllowed: plannerDecision.outcomeAllowed,
        bridgeAllowed,
        reason: "deterministic_configured_selected",
        finalReplySource: finalAssistantResponseSource,
      });
      configuredChainDebug("configured question selected before contact capture", {
        enabledConfiguredQuestionsCount,
        nextConfiguredQuestionId: nextConfiguredQuestion.id,
        nextConfiguredQuestionLabel: nextConfiguredQuestion.label,
        configuredQuestionsComplete: false,
        contactCaptureAllowed: false,
        branchSelected: "configured_flow",
        finalReplySource: finalAssistantResponseSource,
      });
    } else if (contactCaptureAllowedForSelection) {
      presetAssistantReply = buildDeterministicLeadContactCaptureReply(replyLang);
      deterministicContactCaptureChosen = true;
      finalAssistantResponseSource = "exact_contact_capture";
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
      configuredChainDebug("contact capture selected after last configured question", {
        enabledConfiguredQuestionsCount,
        nextConfiguredQuestionId: null,
        nextConfiguredQuestionLabel: null,
        configuredQuestionsComplete: true,
        contactCaptureAllowed: true,
        branchSelected: "contact_capture",
        finalReplySource: finalAssistantResponseSource,
      });
    } else {
      if (deterministicQuestionAllowed && nextConfiguredQuestion && !bridgeAllowed) {
        outcomeBridgeGuardDebug("bridge blocked for deterministic configured selection", {
          plannerStep: plannerDecision.step,
          directAnswerFirstActive,
          serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
          configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
          outcomeAllowed: plannerDecision.outcomeAllowed,
          bridgeAllowed,
          reason: "bridge_disallowed_even_when_configured_candidate_exists",
          finalReplySource: finalAssistantResponseSource,
        });
      }
      if (mustAskContactCaptureNow && nextConfiguredQuestion) {
        configuredChainDebug("contact capture blocked because next configured question still exists", {
          enabledConfiguredQuestionsCount,
          nextConfiguredQuestionId: nextConfiguredQuestion.id,
          nextConfiguredQuestionLabel: nextConfiguredQuestion.label,
        configuredQuestionsComplete: false,
        contactCaptureAllowed: false,
        branchSelected: "configured_flow",
        finalReplySource: finalAssistantResponseSource,
      });
      }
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
      plannerDecision.mustAskFollowUp;
    const configuredLeadQuestionGuard =
      plannerDecision.configuredPromptAllowed &&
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

    try {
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
          !plannerDecision.outcomeAllowed ||
          socialWellbeingTurn ||
          mustAskContactCaptureNow,
        forbidBookingLanguage: salesOutcomeConfig.mode === "lead" && !salesMemory.leadCaptured,
        mustAskFollowUp,
        configuredLeadQuestionGuard,
        postLeadWrapUpMode,
        leadCaptured: Boolean(salesMemory.leadCaptured),
        directAnswerTurn: authoritativeDirectAnswerTurn,
      });
    } catch (error) {
      if (isProvider429Error(error)) {
        if (isDev) {
          console.log(
            "[CHAT_429_DEBUG]",
            JSON.stringify({
              source: "provider_429",
              phase: "build_model_reply",
              sessionId,
              widgetId,
              turnHash: incomingTurnHash,
              userTurnCount,
              lastUserTextPreview: String(lastUserText || "").slice(0, 160),
              sameTurnAlreadyProcessed: false,
              plannerStep: plannerDecision.step,
              finalBranch: authoritativeTurnType,
              assistantMessageAlreadyInserted: false,
              persistBranchAlreadyRan: leadPersistAttemptedThisTurn,
            })
          );
        }
        return NextResponse.json(
          {
            error:
              replyLang === "fi"
                ? "Palvelussa on juuri nyt ruuhkaa. Kokeile hetken päästä uudelleen."
                : "The chat is busy right now. Please try again in a moment.",
          },
          { status: 429 }
        );
      }
      throw error;
    }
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
      plannerDecision.mustAskFollowUp;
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
      try {
        reply = await rewriteToPerfectTwoSentences({
          replyLang,
          draft: reply,
          mustEndWithQuestion: needsQuestion,
          noQuestionAllowed: !needsQuestion,
        });
      } catch (error) {
        if (isProvider429Error(error) && isDev) {
          console.log(
            "[CHAT_429_DEBUG]",
            JSON.stringify({
              source: "provider_429",
              phase: "rewrite_reply",
              sessionId,
              widgetId,
              turnHash: incomingTurnHash,
              userTurnCount,
              lastUserTextPreview: String(lastUserText || "").slice(0, 160),
              sameTurnAlreadyProcessed: false,
              plannerStep: plannerDecision.step,
              finalBranch: authoritativeTurnType,
              assistantMessageAlreadyInserted: false,
              persistBranchAlreadyRan: leadPersistAttemptedThisTurn,
            })
          );
        } else if (error) {
          throw error;
        }
      }
    }
  }

  reply = truncateToTwoSentences(reply);

  if (
    !askedConfiguredQuestionIdThisTurn &&
    turnOrchestrationBranch === "configured_flow" &&
    plannerDecision.configuredFlowAllowed &&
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
    authoritativeTurnType === "configured_flow" &&
    plannerDecision.exactConfiguredOverrideAllowed &&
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

  if (shouldOverrideWithExactConfiguredQuestion && nextConfiguredQuestionAfterReply && bridgeAllowed) {
    const outcomeBridgeReply = buildConfiguredQuestionChainReply({
      replyLang,
      questionLabel: nextConfiguredQuestionAfterReply.label,
      lastUserText,
      previousAssistantText,
    });
    reply = outcomeBridgeReply.reply;
    askedConfiguredQuestionIdThisTurn = nextConfiguredQuestionAfterReply.id;
    rewriteUsedForTurn = false;
    finalAssistantResponseSource = "exact_configured_question";
    configuredBridgeDebug("configured bridge override selected", {
      inferredIntent: outcomeBridgeReply.intent,
      inferredReason: outcomeBridgeReply.reason,
      genericRejected: outcomeBridgeReply.genericRejected,
      chosenBridgeSentence: outcomeBridgeReply.bridgeSentence,
      exactConfiguredLabel: nextConfiguredQuestionAfterReply.label,
      finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
      fallbackUsed: outcomeBridgeReply.fallbackUsed,
    });
    configuredReplyFixDebug({
      configuredQuestionId: nextConfiguredQuestionAfterReply.id,
      configuredQuestionLabel: nextConfiguredQuestionAfterReply.label,
      builtBridgeSentence: outcomeBridgeReply.bridgeSentence,
      finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
    });
    outcomeBridgeDebug("configured question bridge override", {
      plannerStep: plannerDecision.step,
      exactConfiguredQuestionLabel: nextConfiguredQuestionAfterReply.label,
      bridgeMode: outcomeBridgeReply.intent,
      bridgeReason: outcomeBridgeReply.reason,
      fallbackUsed: outcomeBridgeReply.fallbackUsed,
      finalReplySource: finalAssistantResponseSource,
    });
    outcomeBridgeGuardDebug("bridge allowed for configured override", {
      plannerStep: plannerDecision.step,
      directAnswerFirstActive,
      serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
      configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
      outcomeAllowed: plannerDecision.outcomeAllowed,
      bridgeAllowed,
      reason: "configured_override_after_reply",
      finalReplySource: finalAssistantResponseSource,
    });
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
    !leadPersistAttemptedThisTurn &&
    !authoritativeDirectAnswerTurn;

  if (mustBlockSyntheticLeadCompletion && isSyntheticLeadCompletionLikeReply(reply)) {
    const nextConfiguredQuestionForGuard = getNextConfiguredLeadQuestionState(activeLeadQs, salesMemory).nextQuestion;
    if (authoritativeTurnType === "configured_flow" && nextConfiguredQuestionForGuard && bridgeAllowed) {
      const outcomeBridgeReply = buildConfiguredQuestionChainReply({
        replyLang,
        questionLabel: nextConfiguredQuestionForGuard.label,
        lastUserText,
        previousAssistantText,
      });
      reply = outcomeBridgeReply.reply;
      askedConfiguredQuestionIdThisTurn = nextConfiguredQuestionForGuard.id;
      finalAssistantResponseSource = "exact_configured_question";
      configuredBridgeDebug("configured bridge selected from completion guard", {
        inferredIntent: outcomeBridgeReply.intent,
        inferredReason: outcomeBridgeReply.reason,
        genericRejected: outcomeBridgeReply.genericRejected,
        chosenBridgeSentence: outcomeBridgeReply.bridgeSentence,
        exactConfiguredLabel: nextConfiguredQuestionForGuard.label,
        finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
        fallbackUsed: outcomeBridgeReply.fallbackUsed,
      });
      configuredReplyFixDebug({
        configuredQuestionId: nextConfiguredQuestionForGuard.id,
        configuredQuestionLabel: nextConfiguredQuestionForGuard.label,
        builtBridgeSentence: outcomeBridgeReply.bridgeSentence,
        finalReply: String(outcomeBridgeReply.reply || "").slice(0, 260),
      });
      outcomeBridgeDebug("configured question bridge selected from completion guard", {
        plannerStep: plannerDecision.step,
        exactConfiguredQuestionLabel: nextConfiguredQuestionForGuard.label,
        bridgeMode: outcomeBridgeReply.intent,
        bridgeReason: outcomeBridgeReply.reason,
        fallbackUsed: outcomeBridgeReply.fallbackUsed,
        finalReplySource: finalAssistantResponseSource,
      });
      outcomeBridgeGuardDebug("bridge allowed from completion guard", {
        plannerStep: plannerDecision.step,
        directAnswerFirstActive,
        serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
        configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
        outcomeAllowed: plannerDecision.outcomeAllowed,
        bridgeAllowed,
        reason: "completion_guard_configured_bridge",
        finalReplySource: finalAssistantResponseSource,
      });
    } else {
      if (authoritativeTurnType === "configured_flow" && nextConfiguredQuestionForGuard && !bridgeAllowed) {
        outcomeBridgeGuardDebug("bridge blocked from completion guard", {
          plannerStep: plannerDecision.step,
          directAnswerFirstActive,
          serviceDrilldownActive: plannerDecision.serviceDrilldownActive,
          configuredFlowAllowed: plannerDecision.configuredFlowAllowed,
          outcomeAllowed: plannerDecision.outcomeAllowed,
          bridgeAllowed,
          reason: "completion_guard_bridge_blocked",
          finalReplySource: finalAssistantResponseSource,
        });
      }
      reply = mustAskContactCaptureNow && !nextConfiguredQuestionForGuard
        ? buildDeterministicLeadContactCaptureReply(replyLang)
        : buildDeterministicBusinessNarrowingReply({
            replyLang,
            turnIntent,
            context,
            socialAck: socialWellbeingTurn,
            lastUserText,
            previousAssistantText,
          });
      finalAssistantResponseSource = mustAskContactCaptureNow && !nextConfiguredQuestionForGuard ? "exact_contact_capture" : "synthetic_completion_blocked";
    }
  }

  const preOutcomeFollowUpModes = new Set(["greeting", "pure_info", "discovery", "certainty_build", "objection_handling", "pain_clarification"]);
  const shouldEnforcePreOutcomeFollowUp =
    (turnOrchestrationBranch === "discovery" || turnOrchestrationBranch === "service_drilldown") &&
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn &&
    !plannerDecision.mustAnswerUserQuestionFirst &&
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

  let preferenceDebugMeta:
    | {
        detectedPreferenceSignal: boolean;
        chosenReplyMode: string;
      }
    | undefined;
  const humanizedReply =
    turnOrchestrationBranch === "service_drilldown"
      ? (() => {
          const result = humanizeServiceDrilldownReply({
            replyLang,
            reply,
            lastUserText,
            previousAssistantText,
            turnIntent,
            responseSource: finalAssistantResponseSource,
          });
          preferenceDebugMeta = {
            detectedPreferenceSignal: Boolean(result.preferenceSignalDetected),
            chosenReplyMode: String(result.chosenReplyMode || "generic_service_drilldown"),
          };
          return result;
        })()
      : humanizePreOutcomeReply({
          replyLang,
          reply,
          lastUserText,
          previousAssistantText,
          turnIntent,
          branch: turnOrchestrationBranch,
          responseSource: finalAssistantResponseSource,
        });

  if (humanizedReply.changed) {
    reply = humanizedReply.reply;
    finalAssistantResponseSource = humanizedReply.source;
    humanDebug("generic deterministic narrowing replaced by humanized discovery reply", {
      branch: turnOrchestrationBranch,
      reason: humanizedReply.reason,
    });
  } else if (
    (turnOrchestrationBranch === "discovery" ||
      turnOrchestrationBranch === "direct_answer_first" ||
      turnOrchestrationBranch === "service_drilldown") &&
    !new Set(["exact_configured_question", "exact_contact_capture", "terminal_lead_reply", "post_lead", "correction"]).has(
      finalAssistantResponseSource
    )
  ) {
    finalAssistantResponseSource =
      turnOrchestrationBranch === "direct_answer_first" ? "direct_answer_humanized" : "humanized_discovery";
  }

  if (turnOrchestrationBranch === "service_drilldown" && preferenceDebugMeta) {
    preferenceDebug("service drilldown preference decision", {
      detectedPreferenceSignal: preferenceDebugMeta.detectedPreferenceSignal,
      chosenReplyMode: preferenceDebugMeta.chosenReplyMode,
      finalReplySource: finalAssistantResponseSource,
    });
  }

  if (authoritativeDirectAnswerTurn) {
    const leakedConfigured = containsConfiguredQuestionLabel(reply, nextConfiguredQuestionForChain?.label ?? null);
    const leakedContactCapture = previousAssistantAskedContactCapture(reply);
    const leakedOutcomeLike = isOutcomeLikeBinaryAssistantQuestion(reply);
    if (leakedConfigured || leakedContactCapture || leakedOutcomeLike) {
      const before = reply;
      reply = rewriteDirectAnswerReplyWithSafeFollowUp({
        reply,
        replyLang,
        turnIntent,
        context,
        lastUserText,
        previousAssistantText,
      });
      finalAssistantResponseSource = "direct_answer_humanized";
      directAnswerDebug("direct_question_turn_overwrite_blocked", {
        attemptedBranch: leakedConfigured ? "configured_flow" : leakedContactCapture ? "contact_capture" : "outcome_like",
        reason: "authoritative_direct_answer_turn",
      });
      wordingGuardDebug("quality_guard_rewrite", {
        reason: "blocked_late_override_on_direct_answer_turn",
        before: String(before || "").slice(0, 260),
        after: String(reply || "").slice(0, 260),
      });
    }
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

  reply = sanitizeFinalAssistantReply(reply);
  if (!reply) {
    reply = hardcodedFallback(replyLang, "no_reply");
    finalAssistantResponseSource = "hardcoded_fallback";
  }
  if (authoritativeDirectAnswerTurn) {
    directAnswerDebug("service_answer_final", {
      finalReplySource: finalAssistantResponseSource,
      finalReplyPreview: String(reply || "").slice(0, 260),
    });
  }

  const detectedDiscoveryFollowUpKind =
    turnOrchestrationBranch === "direct_answer_first" ? detectDiscoveryFollowUpKind(reply) : null;

  if (detectedDiscoveryFollowUpKind) {
    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:discovery-follow-up-detected",
      message: "discovery follow-up detected",
      data: debugLeadState({
        branch: "direct_answer_first",
        reason: detectedDiscoveryFollowUpKind,
      }),
    });

    salesMemory = {
      ...salesMemory,
      pendingDiscoveryFollowUpKind: detectedDiscoveryFollowUpKind,
      pendingDiscoveryFollowUpAskedAtTurn: userTurnCount,
      pendingDiscoveryFollowUpAnsweredAtTurn: undefined,
    } as RouteSalesMemory;

    outcomeDebug({
      hypothesisId: "H_PENDING_DISCOVERY",
      location: "app/api/chat/public/route.ts:pending-follow-up-stored",
      message: "pending discovery follow-up stored",
      data: debugLeadState({
        branch: "direct_answer_first",
        reason: detectedDiscoveryFollowUpKind,
      }),
    });
  } else if (
    salesMemory.pendingDiscoveryFollowUpKind &&
    (pendingDiscoveryFollowUpMatched ||
      explicitLeadSignalOverridesFollowUpBlock ||
      configuredFlowAlreadyActive ||
      (typeof salesMemory.pendingDiscoveryFollowUpAskedAtTurn === "number" &&
        userTurnCount > salesMemory.pendingDiscoveryFollowUpAskedAtTurn + 1))
  ) {
    salesMemory = {
      ...salesMemory,
      pendingDiscoveryFollowUpKind: undefined,
      pendingDiscoveryFollowUpAskedAtTurn: undefined,
      pendingDiscoveryFollowUpAnsweredAtTurn: undefined,
    } as RouteSalesMemory;
  }

  const shouldStoreServiceListContinuation =
    turnOrchestrationBranch === "direct_answer_first" &&
    isServiceListQuestion(lastUserText) &&
    endsWithQuestion(reply) &&
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn;
  const serviceDrilldownTopicThisTurn =
    plannerDecision.step === "service_drilldown"
      ? plannerDecision.serviceDrilldownTopic || extractServiceDrilldownTopic(lastUserText) || salesMemory.serviceDrilldownTopic
      : null;

  if (serviceDrilldownTopicThisTurn) {
    salesMemory = mergeSalesMemory(salesMemory, {
      serviceDrilldownTopic: serviceDrilldownTopicThisTurn,
      serviceDrilldownStartedAtTurn:
        typeof salesMemory.serviceDrilldownStartedAtTurn === "number"
          ? salesMemory.serviceDrilldownStartedAtTurn
          : userTurnCount,
      serviceDrilldownTurns: Math.min(4, (salesMemory.serviceDrilldownTurns ?? 0) + 1),
      serviceDrilldownAnsweredOnce: true,
    }) as RouteSalesMemory;
  } else if (shouldStoreServiceListContinuation) {
    salesMemory = mergeSalesMemory(salesMemory, {
      serviceDrilldownTopic: SERVICE_LIST_DRILLDOWN_MARKER,
      serviceDrilldownStartedAtTurn: userTurnCount,
      serviceDrilldownTurns: 0,
      serviceDrilldownAnsweredOnce: false,
    }) as RouteSalesMemory;
  } else if (
    salesMemory.serviceDrilldownTopic &&
    ((plannerDecision.turnType === "configured_flow" && plannerDecision.configuredFlowAllowed) ||
      plannerDecision.turnType === "contact_capture" ||
      mustAskContactCaptureNow ||
      leadPersistAttemptedThisTurn ||
      salesMemory.leadCaptured ||
      (typeof salesMemory.serviceDrilldownStartedAtTurn === "number" &&
        userTurnCount > salesMemory.serviceDrilldownStartedAtTurn + 3))
  ) {
    salesMemory = mergeSalesMemory(salesMemory, {
      serviceDrilldownTopic: undefined,
      serviceDrilldownStartedAtTurn: undefined,
      serviceDrilldownTurns: undefined,
      serviceDrilldownAnsweredOnce: undefined,
    }) as RouteSalesMemory;
  }

  const assistantAskedForLeadContactCapture =
    salesOutcomeConfig.mode === "lead" &&
    !salesMemory.leadCaptured &&
    !authoritativeDirectAnswerTurn &&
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
  humanDebug("final reply source", {
    branch: "final_response",
    reason: finalAssistantResponseSource,
    responseSource: finalAssistantResponseSource,
  });
  plannerDebug("final reply source", {
    configuredQuestionsComplete,
    mustAnswerUserQuestionFirst: plannerStepForDebug === "direct_answer_then_discovery",
    configuredFlowAllowed: plannerConfiguredFlowAllowedForDebug,
    configuredPromptAllowed: plannerConfiguredPromptAllowedForDebug,
    exactConfiguredOverrideAllowed: plannerExactConfiguredOverrideAllowedForDebug,
    serviceDrilldownActive: plannerServiceDrilldownActiveForDebug,
    outcomeAllowed: plannerOutcomeAllowedForDebug,
    contactCaptureAllowed: plannerContactCaptureAllowedForDebug,
    structuredPrefillAllowed: plannerStructuredPrefillAllowedForDebug,
    finalReplySource: finalAssistantResponseSource,
    plannerStep: plannerStepForDebug,
    reason: finalAssistantResponseSource,
  });
  plannerDebug("final assistant response before return", {
    configuredQuestionsComplete,
    mustAnswerUserQuestionFirst: plannerStepForDebug === "direct_answer_then_discovery",
    configuredFlowAllowed: plannerConfiguredFlowAllowedForDebug,
    configuredPromptAllowed: plannerConfiguredPromptAllowedForDebug,
    exactConfiguredOverrideAllowed: plannerExactConfiguredOverrideAllowedForDebug,
    serviceDrilldownActive: plannerServiceDrilldownActiveForDebug,
    outcomeAllowed: plannerOutcomeAllowedForDebug,
    contactCaptureAllowed: plannerContactCaptureAllowedForDebug,
    structuredPrefillAllowed: plannerStructuredPrefillAllowedForDebug,
    finalReplySource: finalAssistantResponseSource,
    plannerStep: plannerStepForDebug,
    reason: finalAssistantResponseSource,
    replyPreview: redactDebugText(reply),
  });

  return NextResponse.json(payload);
}
