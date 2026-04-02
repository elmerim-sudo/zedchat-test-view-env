/** Shared turn / stage labels for chat sales orchestration (no runtime deps). */

export type UserTurnType =
  | "greeting"
  | "direct_info_question"
  | "clarification"
  | "neutral_acknowledgment"
  | "pain_statement"
  | "cta_continue_selling"
  | "objection_correction_confusion"
  | "lead_intent"
  | "off_topic"
  | "other";

export type SalesStageLabel =
  | "rapport"
  | "info_discovery"
  | "pain_clarification"
  | "certainty_building"
  | "micro_commitment"
  | "cta_ready"
  | "lead_capture"
  | "post_lead";
