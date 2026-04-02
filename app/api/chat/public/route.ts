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

function hasRealBusinessSignal(text: string, turnIntent: ChatTurnIntent): boolean {
  if (explicitContactOrDemoRequest(text)) return true;
  if (userShowsExplicitLeadFlowInterest(text) || userShowsMeaningfulLeadInterest(text)) return true;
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
  if (substantiveUserTurnCount < 2 || substantiveUserTurnCount > 5 || userTurnCount > 7) return false;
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

function buildDeterministicBusinessNarrowingQuestion(params: { replyLang: "fi" | "en"; turnIntent: TurnIntent; context: string }): string {
  const ctx = String(params.context || "").toLowerCase();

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
}): string {
  const q = buildDeterministicBusinessNarrowingQuestion({
    replyLang: params.replyLang,
    turnIntent: params.turnIntent,
    context: params.context,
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
  const outcomeDebug = (params: {
    message: string;
    data?: Record<string, unknown>;
  }) => {
    if (!isDev) return;
    console.log(`[OUTCOME_DEBUG] ${params.message}`, params.data || {});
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

            if (validation.valid) {
              storedValidConfiguredAnswerThisTurn = true;
              salesMemory = mergeDirectLeadQuestionAnswer({
                memory: salesMemory,
                question: alignedConfiguredQuestion,
                answer: lastUserText,
              });
            } else {
              salesMemory = mergeSalesMemory(salesMemory, {
                currentLeadQuestionId: undefined,
                leadQuestionFlowPaused: true,
                leadQuestionFlowUnlocked: false,
              }) as RouteSalesMemory;
            }
          }
        }

        const nowComplete = areConfiguredLeadQuestionsValidlyComplete(activeLeadQs, salesMemory);
        justCompletedConfiguredQuestionsThisTurn = !hadValidConfiguredCompletionBeforeThisTurn && nowComplete && storedValidConfiguredAnswerThisTurn;
        salesMemory = mergeSalesMemory(salesMemory, {
          leadQuestionFlowCompleted: nowComplete,
        }) as RouteSalesMemory;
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
            } else {
              presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
            }
          } catch (error) {
            console.error("Lead email correction update failed:", error);
            presetAssistantReply = formatLeadEmailCorrectionFailedReply(replyLang);
          }
        }
      }
    }
  } catch (error) {
    console.error("Database Persistence Error:", error);
  }

  const activeLeadQs = getActiveLeadQuestions(salesOutcomeConfig) as LeadQuestionLike[];
  const gateActive = leadQuestionEmailGateActive(salesOutcomeConfig, activeLeadQs);
  const configuredQuestionsComplete = areConfiguredLeadQuestionsValidlyComplete(activeLeadQs, salesMemory);
  const canCaptureLeadEmail = !gateActive || configuredQuestionsComplete;

  const userEmailCandidate = extractContactInfo(lastUserText).email;
  const userPhoneCandidate = extractPhoneFromText(lastUserText);
  hasContactInfoInCurrentUserMessage =
    (Boolean(userEmailCandidate) && isValidEmail(String(userEmailCandidate))) ||
    (Boolean(userPhoneCandidate) && isValidPhone(String(userPhoneCandidate)));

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
  }

  const userTurnCount = Array.isArray(messages) ? messages.filter((m) => m.role === "user").length : 0;
  const substantiveUserTurnCount = countSubstantiveUserTurns(messages);
  const explicitLeadInterest = userShowsExplicitLeadFlowInterest(lastUserText);
  const meaningfulLeadInterest =
    !isNeutralAcknowledgmentOnly(lastUserText) && userShowsMeaningfulLeadInterest(lastUserText);
  const userCorrectionActive = userExpressesFactualCorrection(lastUserText);
  const confusionRecoveryActive = userExpressesConfusionOrMetaComplaint(lastUserText);
  const greetingModeActive =
    !confusionRecoveryActive &&
    !userCorrectionActive &&
    isGreetingOnlyMessage(lastUserText) &&
    !explicitLeadInterest &&
    !explicitContactOrDemoRequest(lastUserText);
  const pureInfoModeActive =
    !confusionRecoveryActive &&
    !userCorrectionActive &&
    !greetingModeActive &&
    isPureInfoIntent(turnIntent as ChatTurnIntent, lastUserText) &&
    !explicitContactOrDemoRequest(lastUserText) &&
    !explicitLeadInterest;
  const noiseUserMessage = isNoiseOnlyMessage(lastUserText);

  const { focus: inferredDiscoveryFocus, known: discoveryKnown } = inferDiscoveryFocus({
    messages,
    lastUserText,
    productType,
    turnIntent,
  });

  const outcomeReadiness = evaluateOutcomeReadiness({
    lastUserText,
    turnIntent: turnIntent as ChatTurnIntent,
    greetingModeActive,
    pureInfoModeActive,
    userCorrectionActive,
    confusionRecoveryActive,
    noiseUserMessage,
    explicitLeadInterest,
    explicitContactOrDemo: explicitContactOrDemoRequest(lastUserText),
    meaningfulLeadInterest,
    socialWellbeingTurn,
  });

  const shouldUnlockLeadFlow =
    salesOutcomeConfig.mode === "lead" &&
    gateActive &&
    !salesMemory.leadCaptured &&
    !salesMemory.leadQuestionFlowPaused &&
    !socialWellbeingTurn &&
    (outcomeReadiness.ready || userAcceptedPreviousOutcomeOffer(lastUserText, previousAssistantText)) &&
    (
      explicitLeadInterest ||
      meaningfulLeadInterest ||
      explicitContactOrDemoRequest(lastUserText) ||
      userAcceptedPreviousOutcomeOffer(lastUserText, previousAssistantText)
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
    message: "lead state after unlock evaluation",
    data: {
      leadQuestionFlowUnlocked: Boolean(salesMemory.leadQuestionFlowUnlocked),
      leadQuestionFlowPaused: Boolean(salesMemory.leadQuestionFlowPaused),
      configuredQuestionsComplete,
      canCaptureLeadEmail,
      socialWellbeingTurn,
      outcomeReadiness: outcomeReadiness.reason,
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

    outcomeDebug({
      message: "contact detection before persist",
      data: {
        hasContactInfoInCurrentUserMessage,
        captureEmail: captureEmail ?? null,
        capturePhone: capturePhone ?? null,
        contactToCapture: contactToCapture ?? null,
      },
    });

    if (contactToCapture) {
      leadPersistAttemptedThisTurn = true;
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

          return NextResponse.json(payload);
        }

        leadPersistFailedThisTurn = true;
        salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: false }) as RouteSalesMemory;
        presetAssistantReply = leadPersistFailedAssistantReply(replyLang);
      } catch (error) {
        console.error("Lead persist flow failed:", error);
        leadPersistFailedThisTurn = true;
        salesMemory = mergeSalesMemory(salesMemory, { awaitingLeadContactCapture: false }) as RouteSalesMemory;
        presetAssistantReply = leadPersistFailedAssistantReply(replyLang);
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
  }

  const hasPriorAssistantReply = Array.isArray(messages)
    ? messages.some((m, i) => i < messages.length - 1 && m.role === "assistant")
    : false;
  const acceptedPreviousOutcomeOffer = userAcceptedPreviousOutcomeOffer(lastUserText, previousAssistantText);
  const forceBusinessNarrowingAfterSocial = socialWellbeingTurn && !hasContactInfoInCurrentUserMessage && !explicitContactOrDemoRequest(lastUserText);
  const forceBusinessNarrowingAfterOutcomeInvalid =
    !salesMemory.leadCaptured &&
    previousAssistantWasOutcomeLike(previousAssistantText) &&
    !acceptedPreviousOutcomeOffer &&
    isClarificationOrInterruption(lastUserText) &&
    !hasContactInfoInCurrentUserMessage;

  if (!presetAssistantReply && greetingModeActive && !salesMemory.leadCaptured) {
    presetAssistantReply = buildDeterministicGreetingReply(replyLang);
  }

  if (!presetAssistantReply && forceBusinessNarrowingAfterSocial) {
    presetAssistantReply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      socialAck: true,
    });
  }

  if (!presetAssistantReply && (forceBusinessNarrowingAfterOutcomeInvalid || shouldContinueSellingAfterOutcomeDecline({
    lastUserText,
    previousAssistantText,
    postLeadWrapUpMode,
    userCorrectionActive,
    confusionRecoveryActive,
    greetingModeActive,
    pureInfoModeActive,
    leadCaptured: Boolean(salesMemory.leadCaptured),
  }))) {
    presetAssistantReply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
    });
  }

  if (!presetAssistantReply && salesOutcomeConfig.mode === "lead" && gateActive && !salesMemory.leadCaptured) {
    const nextConfiguredQuestion = getNextValidConfiguredLeadQuestion(activeLeadQs, salesMemory);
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
      (acceptedPreviousOutcomeOffer ||
        explicitLeadInterest ||
        meaningfulLeadInterest ||
        explicitContactOrDemoRequest(lastUserText) ||
        Boolean(salesMemory.leadQuestionFlowUnlocked));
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
      !hasContactInfoInCurrentUserMessage;

    if (deterministicQuestionAllowed && nextConfiguredQuestion) {
      presetAssistantReply = buildDeterministicConfiguredLeadQuestionReply(replyLang, nextConfiguredQuestion.label);
      askedConfiguredQuestionIdThisTurn = nextConfiguredQuestion.id;
    } else if (mustAskContactCaptureNow) {
      presetAssistantReply = buildDeterministicLeadContactCaptureReply(replyLang);
      deterministicContactCaptureChosen = true;
      salesMemory = mergeSalesMemory(salesMemory, {
        awaitingLeadContactCapture: true,
        currentLeadQuestionId: undefined,
      }) as RouteSalesMemory;
    }
  }

  const discoveryFocus = applyDiscoveryGuardWithMemory({
    initialFocus: inferDiscoveryFocus({ messages, lastUserText, productType, turnIntent }).focus,
    memory: salesMemory,
  });

  const shouldOfferOutcomeNow = shouldAskOutcomeAfterOpening({
    productType,
    turnIntent: turnIntent as ChatTurnIntent,
    userTurnCount,
    substantiveUserTurnCount,
    known: inferDiscoveryFocus({ messages, lastUserText, productType, turnIntent }).known,
    lastUserText,
    greetingModeActive,
    pureInfoModeActive,
    explicitContactOrDemo: explicitContactOrDemoRequest(lastUserText),
    explicitLeadInterest,
    leadCaptured: Boolean(salesMemory.leadCaptured),
    socialWellbeingTurn,
  });

  let reply = String(presetAssistantReply || "").trim();
  let rewriteUsedForTurn = false;

  if (!reply) {
    const mustAskFollowUp = !salesMemory.leadCaptured && !leadPersistAttemptedThisTurn;
    const configuredLeadQuestionGuard =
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
      forbidOutcome: (salesOutcomeConfig.mode === "lead" && gateActive) || !shouldOfferOutcomeNow || socialWellbeingTurn || mustAskContactCaptureNow,
      forbidBookingLanguage: salesOutcomeConfig.mode === "lead" && !salesMemory.leadCaptured,
      mustAskFollowUp,
      configuredLeadQuestionGuard,
      postLeadWrapUpMode,
      leadCaptured: Boolean(salesMemory.leadCaptured),
    });

    if (!reply) {
      reply = hardcodedFallback(replyLang, "no_reply");
    }

    const risk = detectUngroundedRiskClaims(reply, context);
    const num = detectUnsupportedNumbers(reply, context, lastUserText);
    const needsQuestion = !salesMemory.leadCaptured && !leadPersistAttemptedThisTurn;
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

  if (!askedConfiguredQuestionIdThisTurn && salesOutcomeConfig.mode === "lead" && gateActive && !salesMemory.leadCaptured) {
    const askedByReply = activeLeadQs.find((q) => {
      const label = String(q.label || "").trim();
      if (!label) return false;
      const labelNorm = normalize(label);
      const replyNorm = normalize(reply);
      const labelLoose = normalizeCompact(label);
      const replyLoose = normalizeCompact(reply);
      return (
        reply.includes(label) ||
        (labelNorm.length > 0 && replyNorm.includes(labelNorm)) ||
        (labelLoose.length > 0 && replyLoose.includes(labelLoose))
      );
    });

    if (askedByReply) {
      askedConfiguredQuestionIdThisTurn = askedByReply.id;
    }
  }

  const nextConfiguredQuestionAfterReply = getNextValidConfiguredLeadQuestion(activeLeadQs, salesMemory);
  const shouldOverrideWithExactConfiguredQuestion =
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
    (Boolean(salesMemory.currentLeadQuestionId) ||
      Boolean(salesMemory.leadQuestionFlowUnlocked) ||
      acceptedPreviousOutcomeOffer ||
      storedValidConfiguredAnswerThisTurn);

  if (shouldOverrideWithExactConfiguredQuestion && nextConfiguredQuestionAfterReply) {
    reply = buildDeterministicConfiguredLeadQuestionReply(replyLang, nextConfiguredQuestionAfterReply.label);
    askedConfiguredQuestionIdThisTurn = nextConfiguredQuestionAfterReply.id;
    rewriteUsedForTurn = false;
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
    reply = mustAskContactCaptureNow
      ? buildDeterministicLeadContactCaptureReply(replyLang)
      : buildDeterministicBusinessNarrowingReply({ replyLang, turnIntent, context, socialAck: socialWellbeingTurn });
  }

  const preOutcomeFollowUpModes = new Set(["greeting", "pure_info", "discovery", "certainty_build", "objection_handling", "pain_clarification"]);
  const shouldEnforcePreOutcomeFollowUp =
    !salesMemory.leadCaptured &&
    !leadPersistAttemptedThisTurn &&
    !deterministicContactCaptureChosen &&
    !askedConfiguredQuestionIdThisTurn &&
    (socialWellbeingTurn || preOutcomeFollowUpModes.has(greetingModeActive ? "greeting" : pureInfoModeActive ? "pure_info" : "discovery"));

  if (shouldEnforcePreOutcomeFollowUp && !endsWithQuestion(reply)) {
    reply = buildDeterministicBusinessNarrowingReply({
      replyLang,
      turnIntent,
      context,
      socialAck: socialWellbeingTurn,
    });
  }

  if (userDescribesProblemState(lastUserText) && replyUsesBadPainAcknowledgment(reply)) {
    reply = replyLang === "fi"
      ? `Ymmärrän. ${buildDeterministicBusinessNarrowingQuestion({ replyLang, turnIntent, context })}`
      : `I get it. ${buildDeterministicBusinessNarrowingQuestion({ replyLang, turnIntent, context })}`;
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

  return NextResponse.json(payload);
}
