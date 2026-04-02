/**
 * Single decision spine for sales turns: maps resolved REPLY_MODE + classified turn
 * to one next_best_action (source of truth for pacing — keep prompts thin).
 */

import type { ReplyMode } from "@/lib/reply-mode";
import type { SalesStageLabel, UserTurnType } from "@/lib/chat-sales-turn-types";

export type NextBestAction =
  | "answer_only"
  | "answer_plus_smart_follow_up"
  | "clarify_pain"
  | "narrow_situation"
  | "build_certainty"
  | "soft_continue_after_deferral"
  | "offer_cta"
  | "ask_lead_question"
  | "ask_email"
  | "wrap_up"
  | "off_topic_redirect";

export type PipelineDecision = {
  salesStage: SalesStageLabel;
  nextBestAction: NextBestAction;
  nextBestReason: string;
};

export function deriveNextBestAction(params: {
  replyMode: ReplyMode;
  userTurnType: UserTurnType;
  offTopic: boolean;
  answerFirstRequired: boolean;
  ctaReady: boolean;
  emailDeferredInLeadCapture: boolean;
}): PipelineDecision {
  const { replyMode, userTurnType, offTopic, answerFirstRequired, ctaReady, emailDeferredInLeadCapture } =
    params;

  if (offTopic) {
    return {
      salesStage: mapModeToStage(replyMode),
      nextBestAction: "off_topic_redirect",
      nextBestReason: "stay_in_business_lane",
    };
  }

  switch (replyMode) {
    case "post_lead":
      return {
        salesStage: "post_lead",
        nextBestAction: "wrap_up",
        nextBestReason: "lead_done_or_wrap",
      };
    case "user_correction":
      return {
        salesStage: "certainty_building",
        nextBestAction: "answer_plus_smart_follow_up",
        nextBestReason: "fix_fact_then_one_grounded_step",
      };
    case "confusion_recovery":
      return {
        salesStage: "info_discovery",
        nextBestAction: answerFirstRequired
          ? "answer_plus_smart_follow_up"
          : "narrow_situation",
        nextBestReason: "plain_words_then_one_clarifier",
      };
    case "greeting":
      return {
        salesStage: "rapport",
        nextBestAction: "answer_plus_smart_follow_up",
        nextBestReason: "warm_hi_plus_light_invite_no_close",
      };
    case "pure_info":
      return {
        salesStage: "info_discovery",
        nextBestAction: "answer_plus_smart_follow_up",
        nextBestReason: "grounded_answer_then_domain_narrowing_not_cta",
      };
    case "cta_declined_continue_selling":
      return {
        salesStage: "certainty_building",
        nextBestAction: "soft_continue_after_deferral",
        nextBestReason: "defer_not_exit_narrow_or_certainty",
      };
    case "lead_declined":
      return {
        salesStage: "info_discovery",
        nextBestAction: "wrap_up",
        nextBestReason: "respect_no_low_pressure",
      };
    case "pain_clarification":
      return {
        salesStage: "pain_clarification",
        nextBestAction: "clarify_pain",
        nextBestReason: "dual_pain_deepen",
      };
    case "objection_handling":
      return {
        salesStage: "certainty_building",
        nextBestAction: "narrow_situation",
        nextBestReason: "uncertainty_framing_plus_easy_fork",
      };
    case "strict_lead_questions":
      return {
        salesStage: "micro_commitment",
        nextBestAction: "ask_lead_question",
        nextBestReason: "configured_flow_verbatim",
      };
    case "lead_capture":
      if (emailDeferredInLeadCapture) {
        return {
          salesStage: "certainty_building",
          nextBestAction: "build_certainty",
          nextBestReason: "micro_commitment_before_email",
        };
      }
      return {
        salesStage: "lead_capture",
        nextBestAction: "ask_email",
        nextBestReason: "email_when_gate_ok",
      };
    case "certainty_build":
      if (ctaReady && userTurnType !== "direct_info_question" && userTurnType !== "clarification") {
        return {
          salesStage: "cta_ready",
          nextBestAction: "offer_cta",
          nextBestReason: "earned_forward_step",
        };
      }
      return {
        salesStage: "certainty_building",
        nextBestAction: "build_certainty",
        nextBestReason: "logic_and_emotional_certainty",
      };
    case "discovery":
      if (ctaReady) {
        return {
          salesStage: "cta_ready",
          nextBestAction: "offer_cta",
          nextBestReason: "earned_verbal_next_step",
        };
      }
      if (userTurnType === "pain_statement") {
        return {
          salesStage: "pain_clarification",
          nextBestAction: "clarify_pain",
          nextBestReason: "pain_on_table",
        };
      }
      return {
        salesStage: "info_discovery",
        nextBestAction: "narrow_situation",
        nextBestReason: "one_practical_discovery_question",
      };
    default:
      return {
        salesStage: "info_discovery",
        nextBestAction: "narrow_situation",
        nextBestReason: "fallback_unhandled_reply_mode",
      };
  }
}

function mapModeToStage(mode: ReplyMode): SalesStageLabel {
  switch (mode) {
    case "post_lead":
      return "post_lead";
    case "strict_lead_questions":
      return "micro_commitment";
    case "lead_capture":
      return "lead_capture";
    case "greeting":
      return "rapport";
    case "pure_info":
    case "discovery":
      return "info_discovery";
    case "pain_clarification":
      return "pain_clarification";
    case "certainty_build":
    case "objection_handling":
    case "cta_declined_continue_selling":
      return "certainty_building";
    default:
      return "info_discovery";
  }
}
