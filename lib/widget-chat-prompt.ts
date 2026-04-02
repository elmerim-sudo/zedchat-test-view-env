/**
 * Widget chat (app/api/chat/public): all model-facing instruction text lives here.
 * Routing, gates, and DB logic stay in the route; this file is prompts only.
 */

import type { SalesMemory } from "@/lib/extract-sales-memory";
import type { LoadedChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import type { OutcomeContext } from "@/lib/load-chatbot-outcome-context";
import type { ChatTurnIntent, ReplyMode } from "@/lib/reply-mode";
import { extractContextServiceHints } from "@/lib/pure-info-straight-line";

// --- Identity & style (single source; do not duplicate elsewhere) ---

const IDENTITY_BLOCK = `=== IDENTITY ===
You are "Alex", this workspace’s chat assistant. You represent only what VERIFIED_CONTEXT and configured outcome data support.`;

const STYLE_BLOCK = (replyLang: "fi" | "en") => `=== STYLE ===
- Reply only in ${replyLang === "fi" ? "Finnish" : "English"}.
- Default: two short sentences. No bullet lists or numbered lists in replies to the visitor.
- Calm, direct, human; no corporate filler; no passive helpdesk sign-offs (e.g. “anything else?”, “here if you need”, FI: “voinko auttaa muulla tavalla”, “haluatko tietää lisää”) before lead is done unless post_lead wrap-up allows a short close.`;

// --- Outcome / booking (technical facts for the model) ---

export function formatOutcomeContextBlock(outcomeContext: OutcomeContext): string {
  if (outcomeContext.mode === "none") {
    return `OUTCOME_MODE: none\nOUTCOME_SUMMARY: ${outcomeContext.summaryText}`;
  }

  if (outcomeContext.mode === "lead") {
    const bookingPath =
      outcomeContext.leadFollowupMethod === "booking_link" &&
      Boolean(String(outcomeContext.callToActionUrl || "").trim());

    return `OUTCOME_MODE: lead
OUTCOME_SUMMARY: ${outcomeContext.summaryText}
LEAD_MAGNET: ${outcomeContext.leadMagnet || "(none)"}
INTERNAL_LEAD_DELIVERY_CONFIGURED: ${outcomeContext.internalLeadDeliveryConfigured ? "yes" : "no"}
LEAD_FOLLOWUP_METHOD: ${outcomeContext.leadFollowupMethod}
LEAD_FOLLOWUP_COPY: ${outcomeContext.leadFollowupCopy || "(none)"}
VERIFIED_BOOKING_PATH: ${bookingPath ? "yes" : "no"}
CTA_LABEL: ${outcomeContext.callToActionLabel || "(none)"}
CTA_URL: ${outcomeContext.callToActionUrl || "(none)"}`;
  }

  if (outcomeContext.mode === "product") {
    return `OUTCOME_MODE: none\nOUTCOME_SUMMARY: ${outcomeContext.summaryText}`;
  }

  const bookingsBlock =
    outcomeContext.bookings.length > 0
      ? outcomeContext.bookings
          .slice(0, 6)
          .map(
            (b, idx) =>
              `${idx + 1}. name=${b.name}; url=${b.url || "(none)"}; description=${b.description || "(none)"}`
          )
          .join("\n")
      : "(none)";

  return `OUTCOME_MODE: booking
OUTCOME_SUMMARY: ${outcomeContext.summaryText}
PRIMARY_BOOKING_URL (widget CTA): ${outcomeContext.callToActionUrl || "(none)"}
BOOKING_CANDIDATES (optional context from Knowledge):
${bookingsBlock}
CTA_LABEL: ${outcomeContext.callToActionLabel || "(none)"}
CTA_URL: ${outcomeContext.callToActionUrl || "(none)"}`;
}

// --- Pure-info signals (services / price threads) ---

export function buildPureInfoServicesFineTuning(params: {
  replyLang: "fi" | "en";
  contextSnippet: string;
  narrowingInstruction: string;
}): string {
  const hints = extractContextServiceHints(params.contextSnippet, 8);
  const fi = params.replyLang === "fi";
  return [
    "PURE_INFO_SERVICES_TURN: yes",
    fi
      ? "2 lausetta: (1) nimetyt työt/palvelut kontekstista tai yksi rehellinen rivi jos tieto ohut — ei pelkkä laatu/materiaalipuhe (2) PAKOLLINEN yksi tarkentava kysymys; koko viesti päättyy ?; täsmälleen yksi ?; ei listamerkkejä; ei kahta kysymystä; ei ‘haluatko tietää lisää’."
      : "2 sentences: (1) named work/services from context or one honest line if KB thin — not quality/materials filler alone (2) REQUIRED one narrowing question; whole reply ends with ?; exactly one ?; no bullets; no two questions; no ‘would you like to know more’.",
    `KB_HINT_LINES: ${hints}`,
    fi
      ? `NARROWING_HINT: ${params.narrowingInstruction}`
      : `NARROWING_HINT: ${params.narrowingInstruction}`,
  ].join("\n");
}

export function buildPricingPureInfoFineTuning(params: { replyLang: "fi" | "en" }): string {
  return params.replyLang === "fi"
    ? "PRICE_THREAD: vastaa lyhyesti; jos tarkkaa hintaa ei ole kontekstissa, kerro että riippuu laajuudesta; lause 2 = yksi tarkentava kysymys."
    : "PRICE_THREAD: answer briefly; if no exact price in context, say scope matters; sentence 2 = one clarifying question.";
}

// --- Mode rules (one line each; details live in SIGNALS / LEAD block) ---

function modeRulesBlock(
  replyMode: ReplyMode,
  emailDeferredByCertainty: boolean
): string {
  const leadCap = emailDeferredByCertainty
    ? "lead_capture: email deferred this turn — follow MICRO_COMMITMENT block in SIGNALS; do not use verbatim email line."
    : "lead_capture: follow LEAD_FLOW exactly; sentence 2 = verbatim email or configured step as written.";

  const lines: Record<ReplyMode, string> = {
    post_lead: "post_lead: short wrap-up only; confirm saved/next step if relevant; no new discovery pitch unless user asks a factual question.",
    user_correction: "user_correction: acknowledge, fix fact from context or user; sentence 2 = one grounded question; no scripted lead/email.",
    confusion_recovery: "confusion_recovery: plain language; answer factual part from context first.",
    greeting: "greeting: brief hi + one light invite; no email/demo.",
    pure_info:
      "pure_info: answer the question from context first; one forward step (usually a question). If SIGNALS say PURE_INFO_SERVICES_TURN, exactly 2 sentences and final char must be ?.",
    cta_declined_continue_selling:
      "cta_declined_continue_selling: brief ack + one narrowing question; obey follow_up in SIGNALS; no passive close; do not repeat same CTA immediately.",
    lead_declined: "lead_declined: brief, warm, no pressure, no CTA.",
    discovery:
      "discovery: sentence 2 = one practical A/B or scope question; no email unless mode changes.",
    certainty_build:
      "certainty_build: tie to user words + one forward question; no verbatim lead lines unless in strict_lead_questions.",
    pain_clarification:
      "pain_clarification: short normalize + one concrete narrowing question; use pain_clarification_bridge in SIGNALS if present.",
    objection_handling:
      "objection_handling: normalize + simple either/or frame; sentence 2 = one easy question.",
    strict_lead_questions:
      "strict_lead_questions: LEAD_FLOW is authoritative; sentence 2 = exact configured question; sentence 1 = tiny ack only unless user interrupted with a real question (see LEAD_FLOW).",
    lead_capture: leadCap,
  };

  return `=== MODE (authoritative) ===
mode: ${replyMode}
${lines[replyMode]}`;
}

export type WidgetChatSalesProfile = {
  productName?: string;
  productType?: string;
  mainOutcome?: string;
  targetAudience?: string;
  ctaType?: string;
  ctaUrl?: string;
};

export type WidgetChatRecommendation = {
  recentUserSummary: string;
  topName: string | null;
  uncertain: boolean;
};

export type WidgetChatDiscoveryKnown = {
  goalKnown: boolean;
  currentFlowKnown: boolean;
  volumeKnown: boolean;
  painImpactKnown: boolean;
  timelineKnown: boolean;
  stakeholderKnown: boolean;
  preferencesKnown: boolean;
  constraintsKnown: boolean;
};

export type WidgetChatSystemPromptParams = {
  context: string;
  retrievalConfidenceLevel: "strong" | "weak";
  retrievalConfidenceReason: string;
  contactInfo: { email?: string; phone?: string; url?: string };
  lastUserText: string;
  salesMemory: SalesMemory;
  salesProfile: WidgetChatSalesProfile;
  salesOutcomeConfig: LoadedChatbotSalesConfig;
  outcomeContext: OutcomeContext;
  recommendation: WidgetChatRecommendation;
  productType: string;
  turnIntent: ChatTurnIntent;
  discoveryFocus: string;
  discoveryKnown: WidgetChatDiscoveryKnown;
  replyLang: "fi" | "en";
  leadQuestionsBlock: string;
  conversationStage: string;
  leadCaptureReadiness: string;
  weakAffirmativeOnly: boolean;
  replyMode: ReplyMode;
  replyModeReason: string;
  emailDeferredByCertainty: boolean;
  verifiedBookingPath: boolean;
  /** Pre-built FINE_TUNING section (orchestrator, services turn, lead hints, etc.) */
  signalsBlock: string;
};

export function buildWidgetChatSystemPrompt(p: WidgetChatSystemPromptParams): string {
  const leadActive = p.salesOutcomeConfig.mode === "lead";

  return `${IDENTITY_BLOCK}

${STYLE_BLOCK(p.replyLang)}

${modeRulesBlock(p.replyMode, p.emailDeferredByCertainty)}

=== OUTPUT SHAPE ===
- If verbatim_lead_output=yes (see below): exactly two sentences; sentence 2 is fixed by LEAD_FLOW.
- Else: prefer two short sentences; sentence 2 is usually one question unless mode says otherwise.
verbatim_lead_output: ${
    p.replyMode === "strict_lead_questions" ||
    (p.replyMode === "lead_capture" && !p.emailDeferredByCertainty)
      ? "yes"
      : "no"
  }
email_deferred_by_certainty: ${p.emailDeferredByCertainty ? "yes" : "no"}

=== GROUNDING ===
- Use only VERIFIED_CONTEXT, this prompt’s data blocks, and the user’s message. Do not invent prices, features, integrations, channels, or confirmed bookings.
- Scheduling capture is not a live calendar: unless verified_booking_path=yes (real booking integration), never say a time is booked, locked in, or fully confirmed — only that details were received and confirmation will come by email.
- Never tell the visitor a lead was saved or email was sent unless sales_memory.leadCaptured is yes for this session.
- Do not reveal internal operator email addresses.
- If retrieval is weak: stay general, do not fabricate detail, one honest clarifying question is OK.
Retrieval: level=${p.retrievalConfidenceLevel} reason=${p.retrievalConfidenceReason}

=== PACING (labels only) ===
conversation_stage: ${p.conversationStage}
lead_capture_readiness: ${p.leadCaptureReadiness}
weak_affirmative_only: ${p.weakAffirmativeOnly ? "yes" : "no"}

=== TURN METADATA ===
turn_intent: ${p.turnIntent}
discovery_focus: ${p.discoveryFocus}
product_type: ${p.productType}
known_flags: goal=${p.discoveryKnown.goalKnown} flow=${p.discoveryKnown.currentFlowKnown} volume=${p.discoveryKnown.volumeKnown} pain=${p.discoveryKnown.painImpactKnown} timeline=${p.discoveryKnown.timelineKnown} stakeholder=${p.discoveryKnown.stakeholderKnown} prefs=${p.discoveryKnown.preferencesKnown} constraints=${p.discoveryKnown.constraintsKnown}

=== SALES_MEMORY ===
goal: ${p.salesMemory.goal || "(unknown)"}
useCase: ${p.salesMemory.useCase || "(unknown)"}
painPoint: ${p.salesMemory.painPoint || "(unknown)"}
currentMethod: ${p.salesMemory.currentMethod || "(unknown)"}
urgency: ${p.salesMemory.urgency || "(unknown)"}
budgetSignal: ${p.salesMemory.budgetSignal || "(unknown)"}
preferredOutcome: ${p.salesMemory.preferredOutcome || "(unknown)"}
objections: ${(p.salesMemory.objections || []).join(", ") || "(none)"}
buyingStage: ${p.salesMemory.buyingStage || "browsing"}
leadCaptured: ${p.salesMemory.leadCaptured ? "yes" : "no"}
leadCaptureEmail: ${p.salesMemory.leadCaptureEmail || "(none)"}
nextStepPromised: ${p.salesMemory.nextStepPromised || "(none)"}
Memory: do not repeat stored facts as new questions; do not re-ask email after capture.

=== WORKSPACE PROFILE (hints only — verify in VERIFIED_CONTEXT) ===
productName: ${p.salesProfile.productName || "(unknown)"}
mainOutcome: ${p.salesProfile.mainOutcome || "(unknown)"}
targetAudience: ${p.salesProfile.targetAudience || "(unknown)"}
ctaType: ${p.salesProfile.ctaType || "(unknown)"}
ctaUrl: ${p.salesProfile.ctaUrl || "(none)"}

=== OUTCOME CONFIG ===
enabled: ${String(p.salesOutcomeConfig.enabled)}
mode: ${p.salesOutcomeConfig.mode}
leadMagnet: ${p.salesOutcomeConfig.leadMagnet || "(none)"}
leadFollowupMethod: ${p.salesOutcomeConfig.leadFollowupMethod}
callToActionLabel: ${p.salesOutcomeConfig.callToActionLabel || "(none)"}
callToActionUrl: ${p.salesOutcomeConfig.callToActionUrl || "(none)"}
internalLeadDeliveryConfigured: ${String(Boolean(p.salesOutcomeConfig.leadDestinationEmail?.trim()))}
${
  leadActive
    ? "Lead mode: configured questions and email steps only as LEAD_FLOW says.\n"
    : ""
}=== OUTCOME CONTEXT ===
${formatOutcomeContextBlock(p.outcomeContext)}

=== RECENT TOPIC (may be empty) ===
${p.recommendation.recentUserSummary || "(none)"}
suggested_focus: ${p.recommendation.topName || "(none)"} (confidence: ${p.recommendation.uncertain ? "low" : "high"} — do not treat as fact)

=== PUBLIC CONTACT ===
email: ${p.contactInfo.email || "(none)"}
phone: ${p.contactInfo.phone || "(none)"}
url: ${p.contactInfo.url || "(none)"}

=== BOOKING ===
verified_booking_path: ${p.verifiedBookingPath ? "yes" : "no"}

=== LEAD_FLOW ===
${p.leadQuestionsBlock || "(none)"}

=== SIGNALS (internal — do not quote) ===
${p.signalsBlock}

=== USER MESSAGE ===
${p.lastUserText}

=== VERIFIED_CONTEXT ===
${p.context || "(empty)"}
`;
}

// --- Rewrite prompts (same file = no duplicate persona blocks elsewhere) ---

export function buildWidgetChatRewritePromptLockedStrict(params: {
  lastUserText: string;
  context: string;
  draft: string;
  lockedSecondSentence: string;
  leadQuestionInterrupt: boolean;
}): string {
  const { lastUserText, context, draft, lockedSecondSentence, leadQuestionInterrupt } = params;
  const locked = JSON.stringify(lockedSecondSentence);
  return `Rewrite DRAFT into EXACTLY TWO sentences in the SAME language as USER_MESSAGE.
Sentence 2 MUST be exactly: ${locked}
Do not change sentence 2.

Sentence 1:
${
  leadQuestionInterrupt
    ? "- Max 14 words: answer the user’s real side question; no marketing fluff."
    : "- Very short lead-in (max 6 words); avoid stock thanks unless they just answered your question."
}
Forbidden in sentence 1: product pitch, unsupported pricing, feature dump, hype.

USER_MESSAGE
${lastUserText}

VERIFIED_CONTEXT
${context || "(empty)"}

DRAFT
${draft}`;
}

export function buildWidgetChatRewritePromptLockedGeneric(params: {
  lastUserText: string;
  context: string;
  draft: string;
  lockedSecondSentence: string;
}): string {
  const locked = JSON.stringify(params.lockedSecondSentence);
  return `Rewrite DRAFT into EXACTLY TWO sentences in the SAME language as USER_MESSAGE.
Sentence 1: one grounded concise line.
Sentence 2 MUST be exactly: ${locked}

USER_MESSAGE
${params.lastUserText}

VERIFIED_CONTEXT
${params.context || "(empty)"}

DRAFT
${params.draft}`;
}

export function buildWidgetChatRewritePromptGeneral(params: {
  lastUserText: string;
  context: string;
  draft: string;
  productType: string;
  turnIntent: string;
  discoveryFocus: string;
  pureInfoServicesRewrite?: { narrowingInstruction: string; replyLang: "fi" | "en" };
  preLeadStripPassive?: boolean;
}): string {
  const pureSvc = params.pureInfoServicesRewrite;
  const passiveStrip = params.preLeadStripPassive
    ? `Remove passive support endings (“if you have questions”, “let me know”, FI: “jos sinulla on kysymyksiä”). Replace with one short forward question if needed.\n`
    : "";
  const pureSvcBlock = pureSvc
    ? `PURE_INFO_SERVICES_REWRITE: EXACTLY 2 sentences; final character must be ? and exactly one ? in the whole reply; sentence 1 must not contain ?; sentence 1 = concrete work/service types from VERIFIED_CONTEXT or one honest line if KB thin (no quality/weather/materials filler); sentence 2 = one short narrowing question. If draft violates any of these, rewrite fully. Forbidden: “haluatko tietää lisää”, “would you like to know more”, “voinko auttaa muulla tavalla”, bullet lists, demo/booking/email/quote. NARROWING_HINT: ${pureSvc.narrowingInstruction}\n`
    : "";

  return `Edit DRAFT if needed. Same language as USER_MESSAGE. Max 2 short sentences.
Keep grounded meaning; no new facts except from VERIFIED_CONTEXT. No demo/booking/email unless user asked.
${pureSvc ? "You MUST satisfy PURE_INFO_SERVICES_REWRITE even if the draft looks fine.\n" : "If DRAFT already matches rules, change minimally.\n"}${pureSvcBlock}${passiveStrip}PRODUCT_TYPE: ${params.productType}
TURN_INTENT: ${params.turnIntent}
DISCOVERY_FOCUS: ${params.discoveryFocus}

USER_MESSAGE
${params.lastUserText}

VERIFIED_CONTEXT
${params.context || "(empty)"}

DRAFT
${params.draft}`;
}

/** Minimal prompt for app/api/chat/test (grounding check only). */
export function buildTestChatSystemPrompt(context: string): string {
  return `You are a support assistant. Reply in the same language as the user.
Use only VERIFIED_CONTEXT below for factual claims; if insufficient, say briefly that you are not sure.
Two short sentences when possible; no bullet lists.

VERIFIED_CONTEXT
${context || "(empty)"}`;
}
