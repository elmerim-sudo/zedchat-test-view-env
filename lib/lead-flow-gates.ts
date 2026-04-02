import type { ReplyMode } from "@/lib/reply-mode";

export type LeadFlowStartResult = {
  start: boolean;
  blockedReason?: string;
};

export type GateExplainResult = {
  allow: boolean;
  reason: string;
};

/**
 * When configured lead questions may begin (unlock stays false until this is true).
 * Source-of-truth for starting the strict configured sequence — not for individual question text.
 */
export function shouldStartLeadQuestionFlow(params: {
  outcomeModeLead: boolean;
  gateActive: boolean;
  hasConfiguredQuestions: boolean;
  leadCaptured: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  noiseUserMessage: boolean;
  explicitLeadInterest: boolean;
  meaningfulLeadInterest: boolean;
  discoveryEngaged: boolean;
  /** User already answered at least one configured question — flow must stay eligible. */
  hasAnsweredConfiguredQuestion: boolean;
  /** Strict flow paused after user declined a step — resume only with explicit interest. */
  leadQuestionFlowPaused?: boolean;
  /** User message count — discovery-only unlock needs enough turns (avoid premature close). */
  userTurnCount?: number;
}): LeadFlowStartResult {
  const p = params;
  if (!p.outcomeModeLead) return { start: false, blockedReason: "not_lead_mode" };
  if (!p.gateActive) return { start: false, blockedReason: "gate_inactive" };
  if (!p.hasConfiguredQuestions) return { start: false, blockedReason: "no_configured_questions" };
  if (p.leadCaptured) return { start: false, blockedReason: "lead_already_captured" };
  if (p.leadQuestionFlowPaused && !p.explicitLeadInterest) {
    return { start: false, blockedReason: "lead_flow_paused_after_decline" };
  }
  if (p.userCorrectionActive) return { start: false, blockedReason: "user_correcting_fact" };
  if (p.confusionRecoveryActive) return { start: false, blockedReason: "confusion_recovery" };
  if (p.greetingModeActive) return { start: false, blockedReason: "greeting_only" };
  if (p.pureInfoModeActive) return { start: false, blockedReason: "pure_info_turn" };
  if (p.noiseUserMessage) return { start: false, blockedReason: "noise_message" };

  if (p.hasAnsweredConfiguredQuestion) {
    return { start: true, blockedReason: undefined };
  }

  if (p.explicitLeadInterest || p.meaningfulLeadInterest) {
    return { start: true, blockedReason: undefined };
  }
  if (p.discoveryEngaged) {
    const turns = p.userTurnCount ?? 0;
    if (turns >= 3) {
      return { start: true, blockedReason: undefined };
    }
    return { start: false, blockedReason: "discovery_engaged_but_too_early_by_turn_count" };
  }

  return { start: false, blockedReason: "no_meaningful_interest_yet" };
}

/**
 * Whether the configured strict lead-question sequence may run *this turn*.
 * Stricter than unlock — requires certainty and/or micro-commitment / explicit intent.
 */
export function shouldEnterLeadQuestionFlow(params: {
  outcomeModeLead: boolean;
  gateActive: boolean;
  leadCaptured: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  noiseUserMessage: boolean;
  leadQuestionFlowUnlocked: boolean;
  leadQuestionFlowCompleted: boolean;
  leadQuestionFlowPaused: boolean;
  hasNextConfiguredQuestion: boolean;
  hasAnsweredConfiguredQuestion: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemoRequest: boolean;
  /** 0–9 from computeThreeTensCertainty */
  certaintyTotal: number;
  microCommitmentAffirmed: boolean;
  /** User affirmed both sides of a discovery split — deepen before scripted qualification. */
  dualPainSignalThisTurn?: boolean;
  /** Pain / certainty pacing — do not jump to demo/strict yet (see shouldDelayCloseForCertainty). */
  delayCloseForCertainty?: boolean;
  delayCloseReason?: string;
  /** Pain/goal already clear — bypass close-delay so strict flow can start (anti discovery↔certainty loop). */
  painLockedAdvanceStrict?: boolean;
  /** Ack + pain-bridge + micro before demo/strict — blocks entering configured flow this turn. */
  holdOneTurnBeforeCta?: boolean;
}): { enter: boolean; reason: string } {
  const p = params;
  if (!p.outcomeModeLead) return { enter: false, reason: "not_lead_mode" };
  if (!p.gateActive) return { enter: false, reason: "gate_inactive" };
  if (p.leadCaptured) return { enter: false, reason: "lead_already_captured" };
  if (p.userCorrectionActive) return { enter: false, reason: "user_correcting_fact" };
  if (p.confusionRecoveryActive) return { enter: false, reason: "confusion_recovery" };
  if (p.greetingModeActive) return { enter: false, reason: "greeting_only" };
  if (p.pureInfoModeActive) return { enter: false, reason: "pure_info_turn" };
  if (p.noiseUserMessage) return { enter: false, reason: "noise_message" };
  if (!p.leadQuestionFlowUnlocked) return { enter: false, reason: "flow_locked" };
  if (p.leadQuestionFlowCompleted || !p.hasNextConfiguredQuestion) {
    return { enter: false, reason: "no_pending_configured_questions" };
  }
  if (p.leadQuestionFlowPaused && !p.explicitLeadInterest && !p.explicitContactOrDemoRequest) {
    return { enter: false, reason: "lead_flow_paused_after_decline" };
  }

  if (
    p.dualPainSignalThisTurn &&
    !p.hasAnsweredConfiguredQuestion &&
    !p.explicitContactOrDemoRequest &&
    !p.explicitLeadInterest
  ) {
    return { enter: false, reason: "dual_pain_signal_clarify_before_strict_flow" };
  }

  const delayWouldBlock =
    Boolean(p.delayCloseForCertainty) &&
    !p.hasAnsweredConfiguredQuestion &&
    !p.explicitContactOrDemoRequest &&
    !p.explicitLeadInterest;

  if (delayWouldBlock && !p.painLockedAdvanceStrict) {
    return {
      enter: false,
      reason: p.delayCloseReason ?? "close_delayed_for_certainty_pacing",
    };
  }

  if (
    p.holdOneTurnBeforeCta &&
    !p.hasAnsweredConfiguredQuestion &&
    !p.explicitContactOrDemoRequest &&
    !p.explicitLeadInterest
  ) {
    return { enter: false, reason: "hold_one_turn_before_cta" };
  }

  if (p.hasAnsweredConfiguredQuestion) {
    return { enter: true, reason: "continue_configured_sequence" };
  }
  if (p.explicitContactOrDemoRequest || p.explicitLeadInterest) {
    return { enter: true, reason: "explicit_contact_or_lead_intent" };
  }

  if (
    p.painLockedAdvanceStrict &&
    !p.hasAnsweredConfiguredQuestion &&
    !p.dualPainSignalThisTurn
  ) {
    return { enter: true, reason: "pain_locked_skip_repetitive_discovery_cycle" };
  }

  if (p.certaintyTotal >= 7) {
    return { enter: true, reason: "certainty_total_high_enough" };
  }
  if (p.microCommitmentAffirmed && p.certaintyTotal >= 5) {
    return { enter: true, reason: "micro_commitment_affirmed_and_certainty_ok" };
  }

  return { enter: false, reason: "certainty_or_commitment_not_ready_for_strict_flow" };
}

/** Email ask in assistant reply — aligned with replyMode lead_capture and gating. */
export function shouldAskEmailThisTurn(params: {
  outcomeModeLead: boolean;
  leadCaptured: boolean;
  replyMode: ReplyMode;
  gateActive: boolean;
  configuredQuestionsComplete: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  /** User just declined a configured lead step */
  leadStepDeclinedThisTurn?: boolean;
  /** 0–9 sum from computeThreeTensCertainty; optional fine-tuning gate */
  certaintyTotal?: number;
  /** Default 5 — require enough perceived certainty before a natural email ask */
  minCertaintyForEmail?: number;
  /** Same pacing as strict flow — no email ask during bridge turn */
  holdOneTurnBeforeCta?: boolean;
}): GateExplainResult {
  const p = params;
  if (p.leadStepDeclinedThisTurn || p.replyMode === "lead_declined") {
    return { allow: false, reason: "blocked:lead_step_declined_this_turn" };
  }
  if (p.replyMode === "cta_declined_continue_selling") {
    return { allow: false, reason: "blocked:cta_deferral_continue_selling_no_email_yet" };
  }
  if (!p.outcomeModeLead) {
    return { allow: false, reason: "blocked:not_lead_mode" };
  }
  if (p.leadCaptured) {
    return { allow: false, reason: "blocked:lead_already_captured" };
  }
  if (p.userCorrectionActive) {
    return { allow: false, reason: "blocked:user_correcting_fact" };
  }
  if (p.confusionRecoveryActive) {
    return { allow: false, reason: "blocked:confusion_recovery" };
  }
  if (p.greetingModeActive) {
    return { allow: false, reason: "blocked:greeting" };
  }
  if (p.pureInfoModeActive) {
    return { allow: false, reason: "blocked:pure_info" };
  }
  if (p.holdOneTurnBeforeCta) {
    return { allow: false, reason: "blocked:hold_one_turn_before_cta" };
  }
  if (p.replyMode !== "lead_capture") {
    return { allow: false, reason: `blocked:reply_mode_${p.replyMode}` };
  }
  if (p.gateActive && !p.configuredQuestionsComplete) {
    return { allow: false, reason: "blocked:configured_questions_not_complete" };
  }
  if (p.certaintyTotal !== undefined) {
    const min = p.minCertaintyForEmail ?? 5;
    if (p.certaintyTotal < min) {
      return {
        allow: false,
        reason: `blocked:certainty_total_${p.certaintyTotal}_below_${min}`,
      };
    }
  }
  return { allow: true, reason: "allowed:lead_capture_mode_and_gates_ok" };
}

/** Suggests a micro-commitment turn instead of jumping to close — prompt-level hint only. */
export function shouldUseMicroCommitmentThisTurn(params: {
  outcomeModeLead: boolean;
  replyMode: ReplyMode;
  certaintyTotal: number;
  discoveryEngaged: boolean;
  emailAskGateAllow: boolean;
  microCommitmentAffirmed: boolean;
  /** From interpretUserMomentumSignal === pain_revealed */
  painRevealedMomentum?: boolean;
  /** Memory/text says pain/goal lane is already known — prefer micro-commitment over another discovery question. */
  painContextLocked?: boolean;
  /** User just stated a concrete priority lane — micro after bridge, not another discovery spin. */
  freshPrioritySignalThisTurn?: boolean;
}): { use: boolean; reason: string } {
  if (!params.outcomeModeLead) {
    return { use: false, reason: "not_lead_mode" };
  }
  if (params.replyMode === "lead_declined") {
    return { use: false, reason: "lead_declined_mode" };
  }
  if (
    params.replyMode === "cta_declined_continue_selling" &&
    !params.microCommitmentAffirmed &&
    params.certaintyTotal < 6
  ) {
    return { use: true, reason: "soft_defer_or_meta_feedback_light_micro_ok" };
  }
  if (
    params.freshPrioritySignalThisTurn &&
    !params.microCommitmentAffirmed &&
    (params.replyMode === "certainty_build" || params.replyMode === "discovery")
  ) {
    return { use: true, reason: "fresh_priority_micro_after_bridge" };
  }
  if (
    params.painContextLocked &&
    !params.microCommitmentAffirmed &&
    (params.replyMode === "certainty_build" || params.replyMode === "discovery")
  ) {
    return { use: true, reason: "pain_locked_force_micro_not_new_discovery" };
  }
  if (
    params.replyMode === "certainty_build" &&
    !params.microCommitmentAffirmed &&
    params.certaintyTotal <= 5
  ) {
    return { use: true, reason: "certainty_build_use_one_micro_commitment" };
  }
  if (params.replyMode === "pain_clarification") {
    return { use: false, reason: "pain_clarification_use_concrete_follow_up_not_generic_micro" };
  }
  if (
    (params.replyMode === "discovery" || params.replyMode === "certainty_build") &&
    params.painRevealedMomentum &&
    !params.microCommitmentAffirmed &&
    params.certaintyTotal < 7
  ) {
    return { use: true, reason: "after_pain_use_micro_commitment_before_demo" };
  }
  if (params.replyMode === "lead_capture" && !params.emailAskGateAllow) {
    return { use: true, reason: "email_ask_blocked_use_micro_commitment_instead" };
  }
  if (
    params.replyMode === "discovery" &&
    params.discoveryEngaged &&
    params.certaintyTotal >= 3 &&
    params.certaintyTotal < 6
  ) {
    return { use: true, reason: "mid_certainty_optional_micro_commitment" };
  }
  return { use: false, reason: "no" };
}

/** Widget CTA (e.g. booking link) — matches reply-mode gating; explicit outbound overrides stage blocks. */
export function shouldShowCtaThisTurn(params: {
  outcomeModeLead: boolean;
  replyMode: ReplyMode;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  warmSignal: boolean;
  explicitOutboundRequest: boolean;
  leadStepDeclinedThisTurn?: boolean;
  holdOneTurnBeforeCta?: boolean;
  /** Prior user soft-deferred CTA; current message is a substantive answer to the follow-up — allow outcome re-entry sooner. */
  deferRecoveryAllowsCta?: boolean;
  /** Aligns with sales-memory fit depth — block defer re-entry widget CTA on thin context. */
  concreteFitDepth?: number;
}): GateExplainResult {
  const p = params;
  if (p.holdOneTurnBeforeCta && !p.explicitOutboundRequest) {
    return { allow: false, reason: "blocked:hold_one_turn_before_cta" };
  }
  if (p.leadStepDeclinedThisTurn || p.replyMode === "lead_declined") {
    return { allow: false, reason: "blocked:lead_step_declined_this_turn" };
  }
  if (p.userCorrectionActive) {
    return { allow: false, reason: "blocked:user_corrected_bot" };
  }
  if (p.confusionRecoveryActive) {
    return { allow: false, reason: "blocked:confusion_recovery" };
  }
  if (p.greetingModeActive) {
    return { allow: false, reason: "blocked:greeting" };
  }
  if (p.pureInfoModeActive) {
    return { allow: false, reason: "blocked:pure_info" };
  }
  if (!p.outcomeModeLead) {
    return { allow: false, reason: "blocked:not_lead_mode" };
  }

  if (p.explicitOutboundRequest) {
    return { allow: true, reason: "allowed:explicit_outbound" };
  }

  if (p.replyMode === "cta_declined_continue_selling") {
    return { allow: false, reason: "blocked:cta_deferral_no_widget_cta_repeat" };
  }

  if (
    p.deferRecoveryAllowsCta &&
    (p.concreteFitDepth ?? 0) >= 2 &&
    (p.replyMode === "discovery" ||
      p.replyMode === "certainty_build" ||
      p.replyMode === "objection_handling" ||
      p.replyMode === "pain_clarification")
  ) {
    return { allow: true, reason: "allowed:soft_defer_answered_outcome_reentry" };
  }

  const modeBlocksCta =
    p.replyMode === "greeting" ||
    p.replyMode === "confusion_recovery" ||
    p.replyMode === "user_correction" ||
    p.replyMode === "pure_info" ||
    p.replyMode === "discovery" ||
    p.replyMode === "certainty_build" ||
    p.replyMode === "pain_clarification" ||
    p.replyMode === "objection_handling" ||
    p.replyMode === "strict_lead_questions" ||
    p.replyMode === "lead_capture" ||
    p.replyMode === "post_lead";

  if (modeBlocksCta) {
    return { allow: false, reason: `blocked:reply_mode_${p.replyMode}` };
  }

  if (p.warmSignal) {
    return { allow: true, reason: "allowed:warm_signal" };
  }
  return { allow: false, reason: "blocked:no_warm_signal" };
}
