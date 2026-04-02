export const SERVICE_LIST_DRILLDOWN_MARKER = "__service_list__";

export type ChatTurnPlannerStep =
  | "post_lead"
  | "correction"
  | "persist_contact_now"
  | "direct_answer_then_discovery"
  | "contact_capture"
  | "configured_flow"
  | "service_drilldown"
  | "discovery"
  | "outcome"
  | "greeting";

export type ChatTurnPlannerFinalReplySource =
  | "post_lead"
  | "correction"
  | "terminal_lead_reply"
  | "exact_configured_question"
  | "exact_contact_capture"
  | "humanized_discovery"
  | "direct_answer_humanized"
  | "not_selected";

export type ChatTurnAuthoritativeType =
  | "greeting"
  | "direct_answer"
  | "clarification"
  | "discovery"
  | "configured_flow"
  | "contact_capture"
  | "persist_contact_now"
  | "post_lead"
  | "correction";

export type ChatTurnPlannerInput = {
  lastUserText: string;
  previousAssistantText?: string;
  userTurnCount: number;
  substantiveUserTurnCount: number;
  concreteFitDepth: number;
  explicitLeadInterest: boolean;
  meaningfulLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  socialWellbeingTurn: boolean;
  userCorrectionActive: boolean;
  confusionRecoveryActive: boolean;
  postLeadReplyReady: boolean;
  correctionReplyReady: boolean;
  leadCaptured: boolean;
  validContactDetected: boolean;
  canPersistContactNow: boolean;
  directAnswerFirstActive: boolean;
  configuredFlowActive: boolean;
  configuredQuestionsComplete: boolean;
  shouldAskContactCaptureNow: boolean;
  awaitingLeadContactCapture: boolean;
  leadQuestionFlowUnlocked: boolean;
  currentLeadQuestionId?: string | null;
  nextConfiguredQuestionId?: string | null;
  nextConfiguredQuestionLabel?: string | null;
  shouldOfferOutcomeNow: boolean;
  pendingDiscoveryFollowUpBlocksOutcome: boolean;
  humanDiscoveryBridgeBlock: boolean;
  acceptedPreviousOutcomeOffer: boolean;
  hasRealBusinessSignal: boolean;
  userDescribesProblemState: boolean;
  urgencyOrTimingSignal: boolean;
  preferenceSignal: boolean;
  discoveryEngaged: boolean;
  storedValidConfiguredAnswerThisTurn: boolean;
  serviceDrilldownTopic?: string | null;
  serviceDrilldownStartedAtTurn?: number | null;
  serviceDrilldownTurns?: number | null;
  serviceDrilldownAnsweredOnce?: boolean | null;
  locationOnlySignal: boolean;
  serviceSubtopicOnlySignal: boolean;
  firstProblemSignal: boolean;
};

export type ChatTurnPlan = {
  step: ChatTurnPlannerStep;
  turnType: ChatTurnAuthoritativeType;
  reason: string;
  mustAnswerUserQuestionFirst: boolean;
  serviceDrilldownActive: boolean;
  configuredFlowAllowed: boolean;
  outcomeAllowed: boolean;
  configuredPromptAllowed: boolean;
  exactConfiguredOverrideAllowed: boolean;
  contactCaptureAllowed: boolean;
  structuredPrefillAllowed: boolean;
  shouldPersistNow: boolean;
  shouldUseConfiguredQuestion: boolean;
  shouldAskContactCapture: boolean;
  mustAskFollowUp: boolean;
  configuredQuestionId?: string;
  configuredQuestionLabel?: string;
  serviceDrilldownTopic?: string | null;
  finalReplySource: ChatTurnPlannerFinalReplySource;
};

export type OutcomePromotionDecision = {
  score: number;
  ready: boolean;
  reason: string;
};

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCount(text: string): number {
  return normalize(text).split(/\s+/).filter(Boolean).length;
}

export function isServiceListQuestion(text: string): boolean {
  return /\b(mitä palvelu|mitä palveluita|mitä te tarjo|mitä teette|mitä te teette|teettekö muuta|teetteko muuta|mitä muuta te|mitä kaikkea te|mitä osa-alueita|mitä ratkaisuja|what services|what do you (offer|do)|what exactly do you do|what do you do|do you do anything else|do you offer anything else|what areas|what solutions)\b/i.test(
    String(text || "")
  );
}

function isQuestionLike(text: string): boolean {
  return /[?？]/.test(String(text || ""));
}

export function previousAssistantAskedServiceClarifier(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || !isQuestionLike(raw)) return false;
  const n = normalize(raw);
  return (
    /\b(jostain tietystä|jostain tietysta|mistä noista|mista noista|mikä niistä|mika niista|mikä osa|mika osa|mikä alue|mika alue|mikä käyttötapaus|mika kayttotapaus|mikä ratkaisu|mika ratkaisu|which (one|part|area|topic|use case|solution)|what (part|area|topic|use case|solution))\b/i.test(
      n
    ) ||
    /\b(which|what|mikä|mika|mitä|mita)\b.*\b(service|services|area|areas|topic|topics|use case|solution|palvelu|palvelut|osa-alue|aihe|käyttötapaus|ratkaisu)\b/i.test(
      n
    )
  );
}

function previousAssistantDiscussedServices(text: string): boolean {
  const n = normalize(text);
  return (
    previousAssistantAskedServiceClarifier(text) ||
    isServiceListQuestion(text) ||
    /\b(service|services|area|areas|topic|topics|use case|solution|palvelu|palvelut|osa-alue|aihe|käyttötapaus|ratkaisu)\b/i.test(n)
  );
}

export function isShortServiceSubtopicReply(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || isQuestionLike(raw)) return false;
  const n = normalize(raw);
  if (/^(kyllä|kylla|joo|ok|yes|no|ei)$/i.test(n)) return false;
  if (/\b(@|\+?\d[\d\s().-]{6,}\d)\b/.test(raw)) return false;
  return wordCount(raw) >= 1 && wordCount(raw) <= 6;
}

export function extractServiceDrilldownTopic(text: string): string | null {
  return isShortServiceSubtopicReply(text) ? String(text || "").trim().slice(0, 120) : null;
}

function isRecentServiceListContext(input: ChatTurnPlannerInput): boolean {
  return (
    input.serviceDrilldownTopic === SERVICE_LIST_DRILLDOWN_MARKER &&
    typeof input.serviceDrilldownStartedAtTurn === "number" &&
    input.userTurnCount <= input.serviceDrilldownStartedAtTurn + 1
  );
}

export function shouldEnterServiceDrilldown(input: ChatTurnPlannerInput): {
  active: boolean;
  reason: string;
  topic: string | null;
} {
  if (input.leadCaptured) return { active: false, reason: "lead_already_captured", topic: null };
  if (input.awaitingLeadContactCapture) return { active: false, reason: "awaiting_contact_capture", topic: null };
  if (input.acceptedPreviousOutcomeOffer || input.explicitLeadInterest || input.explicitContactOrDemo) {
    return { active: false, reason: "explicit_lead_signal", topic: null };
  }

  const shortTopic = extractServiceDrilldownTopic(input.lastUserText);
  const cameFromServiceQuestion =
    previousAssistantAskedServiceClarifier(input.previousAssistantText || "") ||
    previousAssistantDiscussedServices(input.previousAssistantText || "") ||
    isRecentServiceListContext(input);

  if (shortTopic && cameFromServiceQuestion) {
    return {
      active: true,
      reason: "short_service_subtopic_reply",
      topic: shortTopic,
    };
  }

  const serviceCooldownActive =
    Boolean(input.serviceDrilldownTopic) &&
    input.serviceDrilldownTopic !== SERVICE_LIST_DRILLDOWN_MARKER &&
    (input.serviceDrilldownTurns ?? 0) < 2 &&
    Boolean(input.serviceDrilldownAnsweredOnce) &&
    !input.directAnswerFirstActive &&
    !input.configuredFlowActive &&
    (input.userDescribesProblemState ||
      input.hasRealBusinessSignal ||
      input.meaningfulLeadInterest ||
      input.discoveryEngaged ||
      input.substantiveUserTurnCount >= 2);

  if (serviceCooldownActive) {
    return {
      active: true,
      reason: "service_drilldown_cooldown",
      topic: input.serviceDrilldownTopic || null,
    };
  }

  return { active: false, reason: "service_drilldown_not_active", topic: null };
}

export function shouldStayInServiceDrilldown(input: ChatTurnPlannerInput): {
  active: boolean;
  reason: string;
  topic: string | null;
} {
  return shouldEnterServiceDrilldown(input);
}

function basePlan(params: {
  step: ChatTurnPlannerStep;
  turnType: ChatTurnAuthoritativeType;
  reason: string;
  serviceDrilldownActive?: boolean;
  configuredFlowAllowed?: boolean;
  outcomeAllowed?: boolean;
  configuredPromptAllowed?: boolean;
  exactConfiguredOverrideAllowed?: boolean;
  contactCaptureAllowed?: boolean;
  directAnswerFirst?: boolean;
  shouldPersistNow?: boolean;
  shouldUseConfiguredQuestion?: boolean;
  shouldAskContactCapture?: boolean;
  mustAskFollowUp?: boolean;
  configuredQuestionId?: string;
  configuredQuestionLabel?: string;
  serviceDrilldownTopic?: string | null;
  structuredPrefillAllowed?: boolean;
  finalReplySource: ChatTurnPlannerFinalReplySource;
}): ChatTurnPlan {
  return {
    step: params.step,
    turnType: params.turnType,
    reason: params.reason,
    mustAnswerUserQuestionFirst: Boolean(params.directAnswerFirst),
    serviceDrilldownActive: Boolean(params.serviceDrilldownActive),
    configuredFlowAllowed: Boolean(params.configuredFlowAllowed),
    outcomeAllowed: Boolean(params.outcomeAllowed),
    configuredPromptAllowed: Boolean(params.configuredPromptAllowed),
    exactConfiguredOverrideAllowed: Boolean(params.exactConfiguredOverrideAllowed),
    contactCaptureAllowed: Boolean(params.contactCaptureAllowed),
    structuredPrefillAllowed: Boolean(params.structuredPrefillAllowed),
    shouldPersistNow: Boolean(params.shouldPersistNow),
    shouldUseConfiguredQuestion: Boolean(params.shouldUseConfiguredQuestion),
    shouldAskContactCapture: Boolean(params.shouldAskContactCapture),
    mustAskFollowUp: Boolean(params.mustAskFollowUp),
    configuredQuestionId: params.configuredQuestionId,
    configuredQuestionLabel: params.configuredQuestionLabel,
    serviceDrilldownTopic: params.serviceDrilldownTopic ?? null,
    finalReplySource: params.finalReplySource,
  };
}

export function computeOutcomeReadinessScore(input: {
  userTurnCount: number;
  substantiveUserTurnCount: number;
  concreteFitDepth: number;
  discoveryEngaged: boolean;
  meaningfulLeadInterest: boolean;
  explicitLeadInterest: boolean;
  explicitContactOrDemo: boolean;
  acceptedPreviousOutcomeOffer: boolean;
  urgencyOrTimingSignal: boolean;
  problemSignal: boolean;
  preferenceSignal: boolean;
  serviceDrilldownActive: boolean;
  serviceDrilldownTurns: number;
  greetingModeActive: boolean;
  pureInfoModeActive: boolean;
  socialWellbeingTurn: boolean;
  directAnswerFirstActive: boolean;
  pendingDiscoveryFollowUpBlocksOutcome: boolean;
  humanDiscoveryBridgeBlock: boolean;
  locationOnlySignal: boolean;
  serviceSubtopicOnlySignal: boolean;
  firstProblemSignal: boolean;
  leadCaptured: boolean;
  awaitingLeadContactCapture: boolean;
}): OutcomePromotionDecision {
  if (input.leadCaptured) return { score: 0, ready: false, reason: "lead_already_captured" };
  if (input.awaitingLeadContactCapture) return { score: 0, ready: false, reason: "awaiting_contact_capture" };
  if (input.directAnswerFirstActive) return { score: 0, ready: false, reason: "direct_answer_first" };
  if (input.greetingModeActive) return { score: 0, ready: false, reason: "greeting_mode" };
  if (input.pureInfoModeActive) return { score: 0, ready: false, reason: "pure_info_mode" };
  if (input.socialWellbeingTurn) return { score: 0, ready: false, reason: "social_wellbeing" };
  if (input.pendingDiscoveryFollowUpBlocksOutcome) return { score: 0, ready: false, reason: "pending_follow_up_block" };
  if (input.humanDiscoveryBridgeBlock) return { score: 0, ready: false, reason: "human_bridge_block" };
  if (input.locationOnlySignal) return { score: 0, ready: false, reason: "location_only_signal" };
  if (input.serviceSubtopicOnlySignal) return { score: 0, ready: false, reason: "service_subtopic_only_signal" };
  if (input.firstProblemSignal) return { score: 0, ready: false, reason: "first_problem_signal" };

  if (input.explicitContactOrDemo) return { score: 12, ready: true, reason: "explicit_contact_or_demo" };
  if (input.explicitLeadInterest) return { score: 11, ready: true, reason: "explicit_lead_interest" };
  if (input.acceptedPreviousOutcomeOffer) return { score: 10, ready: true, reason: "accepted_previous_outcome" };

  let score = 0;
  if (input.discoveryEngaged) score += 1;
  if (input.substantiveUserTurnCount >= 3) score += 1;
  if (input.substantiveUserTurnCount >= 5) score += 1;
  if (input.concreteFitDepth >= 2) score += 1;
  if (input.concreteFitDepth >= 4) score += 1;
  if (input.problemSignal) score += 1;
  if (input.preferenceSignal) score += 2;
  if (input.urgencyOrTimingSignal) score += 2;
  if (input.meaningfulLeadInterest) score += 1;
  if (input.serviceDrilldownTurns >= 2) score += 1;
  if (input.serviceDrilldownTurns >= 4) score += 1;
  if (input.serviceDrilldownActive && (input.preferenceSignal || input.urgencyOrTimingSignal)) score += 1;
  if (input.userTurnCount >= 5) score += 1;

  const hasDirectionalSignal =
    input.problemSignal || input.preferenceSignal || input.urgencyOrTimingSignal || input.meaningfulLeadInterest;
  const ready =
    hasDirectionalSignal &&
    input.discoveryEngaged &&
    input.substantiveUserTurnCount >= 3 &&
    score >= 5;

  return {
    score,
    ready,
    reason: ready ? "accumulated_readiness" : "insufficient_accumulated_readiness",
  };
}

export function planChatTurn(input: ChatTurnPlannerInput): ChatTurnPlan {
  const serviceDrilldown = shouldEnterServiceDrilldown(input);
  const hasNextConfiguredQuestion = Boolean(String(input.nextConfiguredQuestionId || "").trim());
  const configuredChainActuallyComplete = !hasNextConfiguredQuestion && input.configuredQuestionsComplete;
  const promotionDecision = computeOutcomeReadinessScore({
    userTurnCount: input.userTurnCount,
    substantiveUserTurnCount: input.substantiveUserTurnCount,
    concreteFitDepth: input.concreteFitDepth,
    discoveryEngaged: input.discoveryEngaged,
    meaningfulLeadInterest: input.meaningfulLeadInterest,
    explicitLeadInterest: input.explicitLeadInterest,
    explicitContactOrDemo: input.explicitContactOrDemo,
    acceptedPreviousOutcomeOffer: input.acceptedPreviousOutcomeOffer,
    urgencyOrTimingSignal: input.urgencyOrTimingSignal,
    problemSignal: input.userDescribesProblemState,
    preferenceSignal: input.preferenceSignal,
    serviceDrilldownActive: serviceDrilldown.active,
    serviceDrilldownTurns: input.serviceDrilldownTurns ?? 0,
    greetingModeActive: input.greetingModeActive,
    pureInfoModeActive: input.pureInfoModeActive,
    socialWellbeingTurn: input.socialWellbeingTurn,
    directAnswerFirstActive: input.directAnswerFirstActive,
    pendingDiscoveryFollowUpBlocksOutcome: input.pendingDiscoveryFollowUpBlocksOutcome,
    humanDiscoveryBridgeBlock: input.humanDiscoveryBridgeBlock,
    locationOnlySignal: input.locationOnlySignal,
    serviceSubtopicOnlySignal: input.serviceSubtopicOnlySignal,
    firstProblemSignal: input.firstProblemSignal,
    leadCaptured: input.leadCaptured,
    awaitingLeadContactCapture: input.awaitingLeadContactCapture,
  });
  const singleSignalOutcomeBlock =
    !input.acceptedPreviousOutcomeOffer &&
    !input.explicitLeadInterest &&
    !input.explicitContactOrDemo &&
    !input.currentLeadQuestionId &&
    !input.awaitingLeadContactCapture &&
    (input.locationOnlySignal || input.serviceSubtopicOnlySignal || input.firstProblemSignal);
  const singleSignalOutcomeReason = input.locationOnlySignal
    ? "location_only_signal"
    : input.serviceSubtopicOnlySignal
    ? "service_subtopic_only_signal"
    : input.firstProblemSignal
    ? "first_problem_signal"
    : "none";
  const readinessByConversation = input.substantiveUserTurnCount >= 3 && input.discoveryEngaged;
  const readinessBySignal =
    input.acceptedPreviousOutcomeOffer ||
    input.explicitLeadInterest ||
    input.explicitContactOrDemo ||
    (input.meaningfulLeadInterest && input.substantiveUserTurnCount >= 3);
  const structuredPrefillAllowedBase =
    Boolean(input.currentLeadQuestionId) ||
    input.awaitingLeadContactCapture ||
    input.shouldAskContactCaptureNow ||
    input.canPersistContactNow;

  const configuredFlowActuallyAllowed =
    hasNextConfiguredQuestion &&
    input.configuredFlowActive &&
    !input.directAnswerFirstActive;
  const outcomeAllowed =
    (!serviceDrilldown.active || promotionDecision.ready) &&
    !input.directAnswerFirstActive &&
    !input.socialWellbeingTurn &&
    !input.greetingModeActive &&
    !input.pendingDiscoveryFollowUpBlocksOutcome &&
    !input.humanDiscoveryBridgeBlock &&
    !singleSignalOutcomeBlock &&
    (readinessBySignal ||
      promotionDecision.ready ||
      (input.shouldOfferOutcomeNow &&
        input.hasRealBusinessSignal &&
        readinessByConversation));

  if (input.correctionReplyReady) {
    return basePlan({
      step: "correction",
      turnType: "correction",
      reason: "correction_reply_ready",
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "correction",
    });
  }

  if (input.postLeadReplyReady) {
    return basePlan({
      step: "post_lead",
      turnType: "post_lead",
      reason: "post_lead_reply_ready",
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "post_lead",
    });
  }

  if (input.canPersistContactNow && input.validContactDetected) {
    return basePlan({
      step: "persist_contact_now",
      turnType: "persist_contact_now",
      reason: "valid_contact_detected",
      shouldPersistNow: true,
      contactCaptureAllowed: true,
      structuredPrefillAllowed: true,
      finalReplySource: "terminal_lead_reply",
    });
  }

  if (input.directAnswerFirstActive) {
    return basePlan({
      step: "direct_answer_then_discovery",
      turnType: "direct_answer",
      reason: "direct_answer_first",
      directAnswerFirst: true,
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "direct_answer_humanized",
    });
  }

  if (input.confusionRecoveryActive) {
    return basePlan({
      step: "correction",
      turnType: "clarification",
      reason: "clarification_requested",
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (
    input.shouldAskContactCaptureNow &&
    configuredChainActuallyComplete &&
    !hasNextConfiguredQuestion &&
    !serviceDrilldown.active &&
    !input.pendingDiscoveryFollowUpBlocksOutcome &&
    !input.humanDiscoveryBridgeBlock
  ) {
    return basePlan({
      step: "contact_capture",
      turnType: "contact_capture",
      reason: "contact_capture_requested",
      contactCaptureAllowed: true,
      shouldAskContactCapture: true,
      structuredPrefillAllowed: true,
      finalReplySource: "exact_contact_capture",
    });
  }

  if (configuredFlowActuallyAllowed) {
    return basePlan({
      step: "configured_flow",
      turnType: "configured_flow",
      reason: "configured_flow_active",
      configuredFlowAllowed: true,
      configuredPromptAllowed: true,
      exactConfiguredOverrideAllowed: true,
      shouldUseConfiguredQuestion: true,
      configuredQuestionId: input.nextConfiguredQuestionId || undefined,
      configuredQuestionLabel: input.nextConfiguredQuestionLabel || undefined,
      structuredPrefillAllowed: true,
      finalReplySource: "exact_configured_question",
    });
  }

  if (serviceDrilldown.active) {
    return basePlan({
      step: "service_drilldown",
      turnType: "discovery",
      reason: serviceDrilldown.reason,
      serviceDrilldownActive: true,
      mustAskFollowUp: true,
      serviceDrilldownTopic: serviceDrilldown.topic,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (input.humanDiscoveryBridgeBlock) {
    return basePlan({
      step: "discovery",
      turnType: "discovery",
      reason: "single_pain_signal_needs_bridge",
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (input.pendingDiscoveryFollowUpBlocksOutcome) {
    return basePlan({
      step: "discovery",
      turnType: "discovery",
      reason: "pending_follow_up_just_answered",
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (singleSignalOutcomeBlock) {
    return basePlan({
      step: "discovery",
      turnType: "discovery",
      reason: `single_signal_guard_${singleSignalOutcomeReason}`,
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (outcomeAllowed) {
    return basePlan({
      step: "outcome",
      turnType: "discovery",
      reason:
        input.acceptedPreviousOutcomeOffer || input.explicitLeadInterest || input.explicitContactOrDemo
          ? "explicit_lead_signal"
          : "outcome_allowed",
      outcomeAllowed: true,
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  if (input.greetingModeActive) {
    return basePlan({
      step: "greeting",
      turnType: "greeting",
      reason: "greeting_mode",
      mustAskFollowUp: true,
      structuredPrefillAllowed: structuredPrefillAllowedBase,
      finalReplySource: "humanized_discovery",
    });
  }

  return basePlan({
    step: "discovery",
    turnType: "discovery",
    reason: input.pureInfoModeActive ? "pure_info_discovery" : "discovery_fallback",
    mustAskFollowUp: true,
    structuredPrefillAllowed: structuredPrefillAllowedBase,
    finalReplySource: "humanized_discovery",
  });
}
