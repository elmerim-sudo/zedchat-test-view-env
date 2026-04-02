import type { SalesMemory } from "@/lib/extract-sales-memory";
import { isWeakAffirmativeOnly } from "@/lib/greeting-detection";
import type { ReplyMode } from "@/lib/reply-mode";

export { isWeakAffirmativeOnly };

/**
 * High-level conversation phase for sales prompting (Straight Line + chatbot pacing).
 * Driven by `replyMode` from `resolveReplyMode` — single source of truth.
 */
export type ConversationStage =
  | "greeting"
  | "discovery"
  | "fit_building"
  | "evaluation"
  | "lead_capture"
  | "post_lead";

/** Whether email / hard CTA is appropriate this turn (heuristic). */
export type LeadCaptureReadiness = "blocked" | "soft" | "ready";

const STAGE_BY_REPLY_MODE: Record<
  ReplyMode,
  {
    conversationStage: ConversationStage;
    leadCaptureReadiness: LeadCaptureReadiness;
    stageHint: string;
  }
> = {
  post_lead: {
    conversationStage: "post_lead",
    leadCaptureReadiness: "ready",
    stageHint: "Lead already captured; short helpful wrap-up, no repeat pitch.",
  },
  user_correction: {
    conversationStage: "discovery",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User corrected a factual claim: acknowledge briefly, fix the fact from VERIFIED_CONTEXT or their correction, stay grounded — no email ask, no CTA, no configured lead questions this turn.",
  },
  confusion_recovery: {
    conversationStage: "discovery",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User is confused or challenging the bot: acknowledge, fix tone, no scripted lead questions or email this turn.",
  },
  greeting: {
    conversationStage: "greeting",
    leadCaptureReadiness: "blocked",
    stageHint:
      "Greet back naturally; one light next step — no demo, email, configured questions, or fake acknowledgments.",
  },
  pure_info: {
    conversationStage: "evaluation",
    leadCaptureReadiness: "blocked",
    stageHint:
      "Answer the factual/product question first; low-pressure follow-up only — no email ask or demo close unless user explicitly asked for next step.",
  },
  lead_declined: {
    conversationStage: "discovery",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User declined a configured lead step (e.g. demo): be warm, no pressure, no next configured question, no email or CTA — offer helpful info or a light next step.",
  },
  cta_declined_continue_selling: {
    conversationStage: "fit_building",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User deferred a suggested next step with “not yet” language OR gave sales meta-feedback — NOT a closed sale. Reduce uncertainty: one relevance bridge + one domain narrowing question or light micro-commitment. FORBIDDEN: passive CS sign-off (“olen täällä jos tarvitset”), repeating the same CTA/email ask this turn, pretending the conversation ended.",
  },
  objection_handling: {
    conversationStage: "fit_building",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User is vague, uncertain, or softly negative: give one clear, calm framing plus a simple either/or or easy choice — no generic coach questions, no email, no CTA.",
  },
  discovery: {
    conversationStage: "discovery",
    leadCaptureReadiness: "blocked",
    stageHint:
      "One concrete, easy question; no hard close or email yet unless user explicitly requests contact.",
  },
  certainty_build: {
    conversationStage: "fit_building",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User is warm but not ready for scripted qualification: one logical benefit + one light practical relief; optional one micro-commitment check — no demo close, no configured LEAD_QUESTIONS, no email ask.",
  },
  pain_clarification: {
    conversationStage: "fit_building",
    leadCaptureReadiness: "blocked",
    stageHint:
      "User affirmed both sides of a pain split (e.g. time AND leads): validate briefly, one grounded benefit bridge, one concrete follow-up (repeat questions vs leakage / volume) — NOT 'tell me about your company' yet, NOT configured LEAD_QUESTIONS, NOT email.",
  },
  strict_lead_questions: {
    conversationStage: "fit_building",
    leadCaptureReadiness: "soft",
    stageHint:
      "Configured lead sequence: verbatim questions only; short acknowledgments between steps.",
  },
  lead_capture: {
    conversationStage: "lead_capture",
    leadCaptureReadiness: "ready",
    stageHint: "Ask for visitor email per LEAD_QUESTIONS when flow is complete.",
  },
};

/**
 * Maps `replyMode` → pacing hints for the system prompt.
 */
export function inferConversationStageContext(params: {
  salesMemory: SalesMemory;
  lastUserText: string;
  replyMode: ReplyMode;
}): {
  conversationStage: ConversationStage;
  leadCaptureReadiness: LeadCaptureReadiness;
  weakAffirmativeOnly: boolean;
  stageHint: string;
} {
  const { salesMemory: m, lastUserText, replyMode } = params;
  const weak = isWeakAffirmativeOnly(lastUserText);

  if (m.leadCaptured || replyMode === "post_lead") {
    return { ...STAGE_BY_REPLY_MODE.post_lead, weakAffirmativeOnly: weak };
  }

  return {
    ...STAGE_BY_REPLY_MODE[replyMode],
    weakAffirmativeOnly: weak,
  };
}
