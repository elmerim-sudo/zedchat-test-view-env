import { userMessageLooksLikeGenuineQuestionOrObjection } from "./lead-questions";
import { isServiceListQuestion } from "./chat-turn-planner";

export type TurnType =
  | "greeting"
  | "clarification"
  | "promise_fulfillment"
  | "direct_answer"
  | "discovery"
  | "configured_flow"
  | "contact_capture"
  | "persist_contact_now"
  | "post_lead"
  | "correction";

export type PendingAssistantPromiseKind =
  | "offer_more_info"
  | "choose_subtopic"
  | "configured_question"
  | "contact_capture"
  | "clarification";

export type PendingAssistantPromise = {
  kind: PendingAssistantPromiseKind;
  topic: string | null;
  exactLabel: string | null;
  expectedResponseType: "binary" | "option" | "free_text" | "contact" | "timing" | "location";
  createdAtTurn: number;
};

export type PendingAssistantPromiseMatch = {
  active: boolean;
  reason: string;
  topic: string | null;
};

export type TurnDecision = {
  turnType: TurnType;
  reason: string;
  mustAnswerUserQuestionFirst: boolean;
  mustAskFollowUp: boolean;
  activeConfiguredQuestionId: string | null;
  nextConfiguredQuestionId: string | null;
  nextConfiguredQuestionLabel: string | null;
  configuredChainComplete: boolean;
  contactCaptureAllowed: boolean;
  configuredFlowAllowed: boolean;
  configuredPromptAllowed: boolean;
  exactConfiguredOverrideAllowed: boolean;
  outcomeAllowed: boolean;
  shouldPersistNow: boolean;
  shouldUseConfiguredQuestion: boolean;
  shouldAskContactCapture: boolean;
  structuredPrefillAllowed: boolean;
  finalReplySource: string;
};

export type ConfiguredQuestionRepeatStatus = "deferred" | "declined";

export type ConfiguredQuestion = {
  id: string;
  label: string;
};

export type ConfiguredFlowStateLike = {
  leadQuestionAnswers?: Record<string, string>;
  currentLeadQuestionId?: string;
  leadQuestionFlowPaused?: boolean;
  leadQuestionFlowCompleted?: boolean;
  configuredQuestionRepeatGuardId?: string;
  configuredQuestionRepeatGuardLabel?: string;
  configuredQuestionRepeatGuardStatus?: ConfiguredQuestionRepeatStatus;
  configuredQuestionRepeatGuardTurn?: number;
};

export type ConfiguredAnswerConsumeResult = {
  accepted: boolean;
  reason: string;
  currentConfiguredQuestionId: string | null;
  currentConfiguredQuestionLabel: string | null;
  answeredQuestionId: string | null;
  answeredQuestionLabel: string | null;
  nextQuestionId: string | null;
  nextQuestionLabel: string | null;
  chainComplete: boolean;
  normalizedAnswer: string | null;
  repeatGuardBefore: {
    id: string | null;
    label: string | null;
    status: ConfiguredQuestionRepeatStatus | null;
  };
  repeatGuardAfter: {
    id: string | null;
    label: string | null;
    status: ConfiguredQuestionRepeatStatus | null;
  };
  memoryPatch: Partial<ConfiguredFlowStateLike>;
};

type OrchestratorInput = {
  postLeadReplyReady: boolean;
  correctionReplyReady: boolean;
  validContactDetected: boolean;
  canPersistContactNow: boolean;
  greetingModeActive: boolean;
  clarificationActive: boolean;
  promiseFulfillmentActive: boolean;
  directAnswerFirstActive: boolean;
  objectionOrDeclineActive?: boolean;
  configuredRepeatBlocked: boolean;
  configuredFlowCandidate: boolean;
  shouldAskContactCaptureNow: boolean;
  activeConfiguredQuestionId: string | null;
  nextConfiguredQuestionId: string | null;
  nextConfiguredQuestionLabel: string | null;
  configuredQuestionsComplete: boolean;
};

export function decideAuthoritativeTurn(input: OrchestratorInput): TurnDecision {
  const nextConfiguredQuestionId = normalizeId(input.nextConfiguredQuestionId);
  const activeConfiguredQuestionId = normalizeId(input.activeConfiguredQuestionId);
  const configuredChainComplete = input.configuredQuestionsComplete && !nextConfiguredQuestionId;

  if (input.correctionReplyReady) {
    return buildDecision({
      turnType: "correction",
      reason: "correction_reply_ready",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (input.postLeadReplyReady) {
    return buildDecision({
      turnType: "post_lead",
      reason: "post_lead_reply_ready",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (input.validContactDetected && input.canPersistContactNow) {
    return buildDecision({
      turnType: "persist_contact_now",
      reason: "valid_contact_detected",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: true,
      shouldPersistNow: true,
    });
  }

  if (input.greetingModeActive) {
    return buildDecision({
      turnType: "greeting",
      reason: "greeting_mode",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (input.clarificationActive) {
    return buildDecision({
      turnType: "clarification",
      reason: "clarification_requested",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (input.promiseFulfillmentActive) {
    return buildDecision({
      turnType: "promise_fulfillment",
      reason: "pending_assistant_promise",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (input.directAnswerFirstActive) {
    return buildDecision({
      turnType: "direct_answer",
      reason: "direct_answer_first",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
      mustAnswerUserQuestionFirst: true,
    });
  }

  if (
    input.configuredFlowCandidate &&
    !input.configuredRepeatBlocked &&
    Boolean(nextConfiguredQuestionId)
  ) {
    return buildDecision({
      turnType: "configured_flow",
      reason: "configured_flow_active",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId,
      nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
      configuredChainComplete: false,
      contactCaptureAllowed: false,
      shouldPersistNow: false,
    });
  }

  if (
    input.shouldAskContactCaptureNow &&
    configuredChainComplete &&
    !input.configuredRepeatBlocked
  ) {
    return buildDecision({
      turnType: "contact_capture",
      reason: "configured_chain_complete_contact_capture",
      activeConfiguredQuestionId,
      nextConfiguredQuestionId: null,
      nextConfiguredQuestionLabel: null,
      configuredChainComplete,
      contactCaptureAllowed: true,
      shouldPersistNow: false,
    });
  }

  return buildDecision({
    turnType: "discovery",
    reason: "discovery_fallback",
    activeConfiguredQuestionId,
    nextConfiguredQuestionId,
    nextConfiguredQuestionLabel: input.nextConfiguredQuestionLabel,
    configuredChainComplete,
    contactCaptureAllowed: false,
    shouldPersistNow: false,
  });
}

export function inferPendingAssistantPromise(params: {
  previousAssistantText?: string;
  currentTurnCount: number;
  activeConfiguredQuestionId?: string | null;
  activeConfiguredQuestionLabel?: string | null;
  awaitingLeadContactCapture?: boolean;
}): PendingAssistantPromise | null {
  const previous = String(params.previousAssistantText || "").trim();
  const activeConfiguredQuestionId = normalizeId(params.activeConfiguredQuestionId);
  const activeConfiguredQuestionLabel = trimOrNull(params.activeConfiguredQuestionLabel);

  if (activeConfiguredQuestionId && activeConfiguredQuestionLabel) {
    return {
      kind: "configured_question",
      topic: null,
      exactLabel: activeConfiguredQuestionLabel,
      expectedResponseType: inferPendingResponseType(activeConfiguredQuestionLabel, previous),
      createdAtTurn: params.currentTurnCount,
    };
  }

  if (params.awaitingLeadContactCapture || previousAssistantAskedContactCapture(previous)) {
    return {
      kind: "contact_capture",
      topic: null,
      exactLabel: null,
      expectedResponseType: "contact",
      createdAtTurn: params.currentTurnCount,
    };
  }

  if (looksLikeOfferMoreInfo(previous)) {
    return {
      kind: "offer_more_info",
      topic: inferOfferMoreInfoTopic(previous),
      exactLabel: null,
      expectedResponseType: "binary",
      createdAtTurn: params.currentTurnCount,
    };
  }

  if (looksLikeChooseSubtopic(previous)) {
    return {
      kind: "choose_subtopic",
      topic: null,
      exactLabel: null,
      expectedResponseType: "option",
      createdAtTurn: params.currentTurnCount,
    };
  }

  if (looksLikeClarificationPrompt(previous)) {
    return {
      kind: "clarification",
      topic: null,
      exactLabel: null,
      expectedResponseType: "free_text",
      createdAtTurn: params.currentTurnCount,
    };
  }

  return null;
}

export function matchPendingAssistantPromise(params: {
  promise: PendingAssistantPromise | null;
  userText: string;
}): PendingAssistantPromiseMatch {
  const userText = String(params.userText || "").trim();
  if (!params.promise) {
    return { active: false, reason: "no_pending_promise", topic: null };
  }
  if (!userText) {
    return { active: false, reason: "empty_user_turn", topic: null };
  }
  if (looksLikeClarificationRequest(userText)) {
    return { active: false, reason: "clarification_request", topic: null };
  }
  if (userMessageLooksLikeGenuineQuestionOrObjection(userText)) {
    return { active: false, reason: "direct_question_or_objection", topic: null };
  }

  if (params.promise.kind === "offer_more_info") {
    if (Boolean(normalizeBinaryAnswer(userText)) || looksLikeInformationSeeking(userText)) {
      return {
        active: true,
        reason: "accepted_more_info_offer",
        topic: params.promise.topic || inferOfferMoreInfoTopic(userText),
      };
    }
    return { active: false, reason: "offer_not_accepted", topic: null };
  }

  if (params.promise.kind === "choose_subtopic") {
    const chosenTopic = inferChosenSubtopic(userText);
    if (chosenTopic) {
      return { active: true, reason: "subtopic_selected", topic: chosenTopic };
    }
    if (looksLikeShortMeaningfulAnswer(userText)) {
      return {
        active: true,
        reason: "short_subtopic_reply",
        topic: stripTrailingPunctuation(userText),
      };
    }
    return { active: false, reason: "no_subtopic_selected", topic: null };
  }

  return { active: false, reason: "promise_kind_not_fulfilled_here", topic: null };
}

export function buildGreetingReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Moi! Mistä haluat aloittaa?"
    : "Hey! What do you want to start with?";
}

export function buildContactCaptureReply(replyLang: "fi" | "en"): string {
  return replyLang === "fi"
    ? "Heitä vaan sposti tai numero, niin laitan tän etenemään?"
    : "Send your email or phone number and I'll get this moving?";
}

export function buildConfiguredQuestionReply(questionLabel: string): string {
  return String(questionLabel || "").trim();
}

export function buildClarificationReply(params: {
  replyLang: "fi" | "en";
  previousAssistantText?: string;
}): string {
  const previous = String(params.previousAssistantText || "").trim();
  const previousSentence = getFirstSentence(previous);

  if (previousAssistantAskedLocationQuestion(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin sitä, missä päin tämä olisi ajankohtainen. Missä päin tätä mietit?"
      : "I meant which area this would be relevant in. Which area are you thinking about?";
  }

  if (isTimingLikeText(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin siis aikataulua. Milloin tämän pitäisi edetä?"
      : "I meant the timing. When would you want this to move?";
  }

  if (previousAssistantAskedContactCapture(previous)) {
    return params.replyLang === "fi"
      ? "Tarkotin sitä, että voit laittaa tähän spostin tai numeron. Kumpi on sulle helpompi?"
      : "I meant you can send your email or phone number here. Which one is easier for you?";
  }

  if (previousSentence && /[?？]\s*$/.test(previousSentence)) {
    return params.replyLang === "fi"
      ? `Tarkotin tätä aiempaa kysymystä. ${normalizeSentenceEnding(previousSentence)}`
      : `I meant that earlier question. ${normalizeSentenceEnding(previousSentence)}`;
  }

  if (previousSentence) {
    return params.replyLang === "fi"
      ? `${normalizeSentenceEnding(previousSentence)} Mikä kohta siinä jäi epäselväksi?`
      : `${normalizeSentenceEnding(previousSentence)} Which part of that felt unclear?`;
  }

  return params.replyLang === "fi"
    ? "Tarkotan tätä vähän selkeämmin. Mikä kohta jäi epäselväksi?"
    : "Let me put that more clearly. Which part felt unclear?";
}

export function sanitizeBranchReply(params: {
  turnType: TurnType;
  reply: string;
  replyLang: "fi" | "en";
  mustAskFollowUp?: boolean;
  fallbackQuestion?: string | null;
}): string {
  let next = String(params.reply || "").trim();
  if (!next) return "";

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
    .trim();

  if (!next) {
    return params.mustAskFollowUp && params.fallbackQuestion ? ensureQuestion(params.fallbackQuestion) : "";
  }

  const sentences = splitIntoSentences(next).slice(0, 2);
  next = sentences.join(" ").trim();

  if (!next) {
    return params.mustAskFollowUp && params.fallbackQuestion ? ensureQuestion(params.fallbackQuestion) : "";
  }

  if (params.mustAskFollowUp && !endsWithQuestion(next) && params.fallbackQuestion) {
    const firstSentence = getFirstSentence(next);
    if (firstSentence) {
      next = `${normalizeSentenceEnding(firstSentence)} ${ensureQuestion(params.fallbackQuestion)}`.trim();
    } else {
      next = ensureQuestion(params.fallbackQuestion);
    }
  }

  if (looksLikeDanglingSentenceFragment(next)) {
    return params.mustAskFollowUp && params.fallbackQuestion ? ensureQuestion(params.fallbackQuestion) : "";
  }

  return next;
}

export function detectAuthoritativeDirectAnswerTurn(params: {
  lastMessageRole?: string;
  lastUserText: string;
  context: string;
  turnIntent: string;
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
  if (!trimOrNull(params.context)) return { active: false, reason: "missing_verified_context" };

  const intentDrivenQuestion = new Set([
    "generic_info",
    "pricing",
    "features",
    "how_it_works",
    "comparison",
    "contact",
    "objection",
  ]).has(String(params.turnIntent || ""));
  const genuineQuestionOrObjection = userMessageLooksLikeGenuineQuestionOrObjection(params.lastUserText);
  const serviceQuestion = isServiceListQuestion(params.lastUserText);

  if (genuineQuestionOrObjection) return { active: true, reason: "genuine_question_or_objection" };
  if (serviceQuestion) return { active: true, reason: "service_question" };
  if (intentDrivenQuestion) return { active: true, reason: `turn_intent_${params.turnIntent}` };

  return { active: false, reason: "no_direct_answer_signal" };
}

export function isValidConfiguredAnswerForQuestion(params: {
  question: ConfiguredQuestion;
  userText: string;
  previousAssistantText?: string;
}): { valid: boolean; answerType: "binary" | "timing" | "location" | "contact" | "free_text"; reason: string; normalizedAnswer: string | null } {
  const answerType = inferPendingResponseType(params.question.label, String(params.previousAssistantText || ""));
  const userText = String(params.userText || "").trim();

  if (!userText) {
    return { valid: false, answerType, reason: "empty", normalizedAnswer: null };
  }

  if (answerType === "binary") {
    const normalized = normalizeActiveConfiguredBinaryAnswer(userText);
    if (normalized) {
      return { valid: true, answerType, reason: "valid_binary_answer", normalizedAnswer: normalized };
    }
    if (looksLikeClarificationRequest(userText) || looksLikeInformationSeeking(userText) || userMessageLooksLikeGenuineQuestionOrObjection(userText)) {
      return { valid: false, answerType, reason: "clarification_or_interruption", normalizedAnswer: null };
    }
    return { valid: false, answerType, reason: "invalid_binary_answer", normalizedAnswer: null };
  }

  if (looksLikeClarificationRequest(userText) || userMessageLooksLikeGenuineQuestionOrObjection(userText)) {
    return { valid: false, answerType, reason: "clarification_or_interruption", normalizedAnswer: null };
  }

  if (answerType === "timing") {
    if (extractContactInfo(userText).email || extractPhoneFromText(userText)) {
      return { valid: false, answerType, reason: "contact_not_valid_timing_answer", normalizedAnswer: null };
    }
    return hasTimingSignal(userText)
      ? { valid: true, answerType, reason: "valid_timing_answer", normalizedAnswer: stripTrailingPunctuation(userText) }
      : { valid: false, answerType, reason: "missing_timing_signal", normalizedAnswer: null };
  }

  if (answerType === "location") {
    if (looksLikeBinaryAnswerText(userText)) {
      return { valid: false, answerType, reason: "binary_not_valid_location_answer", normalizedAnswer: null };
    }
    if (extractContactInfo(userText).email || extractPhoneFromText(userText)) {
      return { valid: false, answerType, reason: "contact_not_valid_location_answer", normalizedAnswer: null };
    }
    return hasLocationSignal(userText)
      ? { valid: true, answerType, reason: "valid_location_answer", normalizedAnswer: stripTrailingPunctuation(userText) }
      : { valid: false, answerType, reason: "missing_location_signal", normalizedAnswer: null };
  }

  if (answerType === "contact") {
    const email = extractContactInfo(userText).email;
    const phone = extractPhoneFromText(userText);
    if (email && isValidEmail(email)) {
      return { valid: true, answerType, reason: "valid_contact_answer", normalizedAnswer: email };
    }
    if (phone && isValidPhone(phone)) {
      return { valid: true, answerType, reason: "valid_contact_answer", normalizedAnswer: phone };
    }
    return { valid: false, answerType, reason: "invalid_contact_answer", normalizedAnswer: null };
  }

  return looksLikeShortMeaningfulAnswer(userText)
    ? {
        valid: true,
        answerType,
        reason: "valid_free_text_answer",
        normalizedAnswer: stripTrailingPunctuation(userText),
      }
    : { valid: false, answerType, reason: "invalid_free_text_answer", normalizedAnswer: null };
}

export function getNextConfiguredQuestion(params: {
  questions: ConfiguredQuestion[];
  answers: Record<string, string>;
}): ConfiguredQuestion | null {
  for (const question of params.questions) {
    const answer = String(params.answers[question.id] || "").trim();
    if (!answer) return question;
    if (!isValidConfiguredAnswerForQuestion({ question, userText: answer }).valid) return question;
  }
  return null;
}

export function consumeConfiguredAnswer(params: {
  memory: ConfiguredFlowStateLike;
  questions: ConfiguredQuestion[];
  userText: string;
  previousAssistantText?: string;
}): ConfiguredAnswerConsumeResult {
  const repeatGuardBefore = {
    id: trimOrNull(params.memory.configuredQuestionRepeatGuardId),
    label: trimOrNull(params.memory.configuredQuestionRepeatGuardLabel),
    status: params.memory.configuredQuestionRepeatGuardStatus || null,
  };
  const currentQuestion = getAuthoritativeCurrentConfiguredQuestion({
    questions: params.questions,
    memory: params.memory,
  });

  if (!currentQuestion) {
    const nextQuestion = getNextConfiguredQuestion({
      questions: params.questions,
      answers: params.memory.leadQuestionAnswers || {},
    });
    return {
      accepted: false,
      reason: "no_active_configured_question",
      currentConfiguredQuestionId: null,
      currentConfiguredQuestionLabel: null,
      answeredQuestionId: null,
      answeredQuestionLabel: null,
      nextQuestionId: nextQuestion?.id ?? null,
      nextQuestionLabel: nextQuestion?.label ?? null,
      chainComplete: !nextQuestion,
      normalizedAnswer: null,
      repeatGuardBefore,
      repeatGuardAfter: repeatGuardBefore,
      memoryPatch: {},
    };
  }

  const validation = isValidConfiguredAnswerForQuestion({
    question: currentQuestion,
    userText: params.userText,
    previousAssistantText: params.previousAssistantText,
  });

  if (!validation.valid) {
    const nextQuestion = getNextConfiguredQuestion({
      questions: params.questions,
      answers: params.memory.leadQuestionAnswers || {},
    });
    return {
      accepted: false,
      reason: validation.reason,
      currentConfiguredQuestionId: currentQuestion.id,
      currentConfiguredQuestionLabel: currentQuestion.label,
      answeredQuestionId: null,
      answeredQuestionLabel: null,
      nextQuestionId: nextQuestion?.id ?? null,
      nextQuestionLabel: nextQuestion?.label ?? null,
      chainComplete: !nextQuestion,
      normalizedAnswer: null,
      repeatGuardBefore,
      repeatGuardAfter: repeatGuardBefore,
      memoryPatch: {},
    };
  }

  const nextAnswers = {
    ...(params.memory.leadQuestionAnswers || {}),
    [currentQuestion.id]: String(validation.normalizedAnswer || params.userText || "").trim(),
  };
  const nextQuestion = getNextConfiguredQuestion({
    questions: params.questions,
    answers: nextAnswers,
  });
  const chainComplete = !nextQuestion;
  const memoryPatch: Partial<ConfiguredFlowStateLike> = {
    leadQuestionAnswers: nextAnswers,
    currentLeadQuestionId: undefined,
    leadQuestionFlowPaused: false,
    leadQuestionFlowCompleted: chainComplete,
    configuredQuestionRepeatGuardId: undefined,
    configuredQuestionRepeatGuardLabel: undefined,
    configuredQuestionRepeatGuardStatus: undefined,
    configuredQuestionRepeatGuardTurn: undefined,
  };

  return {
    accepted: true,
    reason: validation.reason,
    currentConfiguredQuestionId: currentQuestion.id,
    currentConfiguredQuestionLabel: currentQuestion.label,
    answeredQuestionId: currentQuestion.id,
    answeredQuestionLabel: currentQuestion.label,
    nextQuestionId: nextQuestion?.id ?? null,
    nextQuestionLabel: nextQuestion?.label ?? null,
    chainComplete,
    normalizedAnswer: String(validation.normalizedAnswer || "").trim() || null,
    repeatGuardBefore,
    repeatGuardAfter: {
      id: null,
      label: null,
      status: null,
    },
    memoryPatch,
  };
}

function buildDecision(params: {
  turnType: TurnType;
  reason: string;
  activeConfiguredQuestionId: string | null;
  nextConfiguredQuestionId: string | null;
  nextConfiguredQuestionLabel: string | null;
  configuredChainComplete: boolean;
  contactCaptureAllowed: boolean;
  shouldPersistNow: boolean;
  mustAnswerUserQuestionFirst?: boolean;
}): TurnDecision {
  const mustAskFollowUp = new Set<TurnType>([
    "greeting",
    "clarification",
    "promise_fulfillment",
    "direct_answer",
    "discovery",
  ]).has(params.turnType);

  return {
    turnType: params.turnType,
    reason: params.reason,
    mustAnswerUserQuestionFirst: Boolean(params.mustAnswerUserQuestionFirst),
    mustAskFollowUp,
    activeConfiguredQuestionId: params.activeConfiguredQuestionId,
    nextConfiguredQuestionId: params.nextConfiguredQuestionId,
    nextConfiguredQuestionLabel: params.nextConfiguredQuestionLabel,
    configuredChainComplete: params.configuredChainComplete,
    contactCaptureAllowed: params.contactCaptureAllowed,
    configuredFlowAllowed: params.turnType === "configured_flow",
    configuredPromptAllowed:
      params.turnType === "configured_flow" || params.turnType === "contact_capture",
    exactConfiguredOverrideAllowed: false,
    outcomeAllowed: false,
    shouldPersistNow: params.shouldPersistNow,
    shouldUseConfiguredQuestion: params.turnType === "configured_flow",
    shouldAskContactCapture: params.turnType === "contact_capture",
    structuredPrefillAllowed:
      params.turnType === "configured_flow" ||
      params.turnType === "contact_capture" ||
      params.turnType === "persist_contact_now",
    finalReplySource:
      params.turnType === "post_lead"
        ? "post_lead"
        : params.turnType === "correction"
        ? "correction"
        : params.turnType === "persist_contact_now"
        ? "terminal_lead_reply"
        : params.turnType === "configured_flow"
        ? "exact_configured_question"
        : params.turnType === "contact_capture"
        ? "exact_contact_capture"
        : params.turnType === "greeting"
        ? "greeting_preset"
        : params.turnType === "clarification"
        ? "clarification_preset"
        : params.turnType === "promise_fulfillment"
        ? "promise_fulfillment"
        : params.turnType === "direct_answer"
        ? "direct_answer"
        : "discovery",
  };
}

function getAuthoritativeCurrentConfiguredQuestion(params: {
  questions: ConfiguredQuestion[];
  memory: ConfiguredFlowStateLike;
}): ConfiguredQuestion | null {
  if (!Array.isArray(params.questions) || params.questions.length === 0) return null;

  const authoritativeQuestionId =
    trimOrNull(params.memory.currentLeadQuestionId) ||
    trimOrNull(params.memory.configuredQuestionRepeatGuardId);

  if (!authoritativeQuestionId) return null;

  const question = params.questions.find((item) => item.id === authoritativeQuestionId) || null;
  if (!question) return null;

  const existingAnswer = String(params.memory.leadQuestionAnswers?.[question.id] || "").trim();
  if (existingAnswer && isValidConfiguredAnswerForQuestion({ question, userText: existingAnswer }).valid) {
    return null;
  }

  return question;
}

function inferPendingResponseType(questionLabel: string, previousAssistantText: string): "binary" | "timing" | "location" | "contact" | "free_text" {
  if (isContactLikeText(questionLabel) || isContactLikeText(previousAssistantText)) return "contact";
  if (isTimingLikeText(questionLabel) || isTimingLikeText(previousAssistantText)) return "timing";
  if (isLocationLikeText(questionLabel) || isLocationLikeText(previousAssistantText)) return "location";
  if (isBinaryQuestionLabel(questionLabel) || isOutcomeLikeBinaryQuestion(previousAssistantText)) return "binary";
  return "free_text";
}

function isBinaryQuestionLabel(label: string): boolean {
  return /(^|\s)(onko|olisiko|haluatko|teettekö|do you|would you|are you|can you|yes\/no|yes no)(\s|$)/i.test(
    normalize(label)
  );
}

function normalizeActiveConfiguredBinaryAnswer(value: string): string | null {
  const direct = normalizeBinaryAnswer(value);
  if (direct) return direct;

  const raw = String(value || "").trim();
  const compact = raw.toLowerCase().replace(/\s+/g, "");
  if (/^(ktllä|ktylla|kylä|kyla|kylläa|yess|yees)$/i.test(compact)) {
    return /[äÄ]/.test(raw) ? "kyllä" : "yes";
  }
  if (/^(eii|nno|noo)$/i.test(compact)) {
    return /^(ei)/i.test(compact) ? "ei" : "no";
  }
  return null;
}

function normalizeBinaryAnswer(value: string): string | null {
  const n = normalize(value);
  if (/^(kyllä|kylla|joo|juu|jep|jees|ok|okei|yes|yep|yeah|sure|absolutely|totta kai|tottakai|of course)$/i.test(n)) {
    return String(value || "").trim();
  }
  if (/^(ei|en|ei kiitos|en kiitos|no|nope|not now|maybe later)$/i.test(n)) {
    return String(value || "").trim();
  }
  return null;
}

function looksLikeBinaryAnswerText(value: string): boolean {
  return Boolean(normalizeBinaryAnswer(value)) || /^(ok|okei|sure|selvä)$/i.test(normalize(value));
}

function looksLikeOfferMoreInfo(text: string): boolean {
  const n = normalize(text);
  return (
    /\b(kiinnostaisko|kiinnostaisiko|kiinostaako|haluaisitko|haluatko|would you like|do you want)\b/i.test(n) &&
    /\b(kuulla|tietää|hear|know|open up|explain)\b/i.test(n) &&
    /(lisää|more)/i.test(n)
  );
}

function inferOfferMoreInfoTopic(text: string): string | null {
  const raw = String(text || "").trim();
  const match =
    raw.match(/\b(?:lisää|more)\s+(?:siitä\s+)?([^.?!,]+)/i) ||
    raw.match(/\babout\s+([^.?!,]+)/i) ||
    raw.match(/\b(?:kuulla|hear|explain)\s+([^.?!,]+)/i);
  return trimOrNull(match?.[1] || "");
}

function looksLikeChooseSubtopic(text: string): boolean {
  if (!/[?？]/.test(String(text || ""))) return false;
  const n = normalize(text);
  return (
    /\b(vai|or)\b/.test(n) &&
    /\b(palvelu|palvelut|service|services|hinta|hinnat|pricing|price|prosessi|process|miten tämä toimii|how this works|implementation|toteutus)\b/.test(
      n
    )
  );
}

function inferChosenSubtopic(text: string): string | null {
  const n = normalize(text);
  if (/\b(hinta|hinnat|pricing|price|budget|budjetti)\b/i.test(n)) return "pricing";
  if (/\b(palvelu|palvelut|service|services|offer|offering)\b/i.test(n)) return "services";
  if (/\b(prosessi|process|how it works|miten tämä toimii|implementation|toteutus)\b/i.test(n)) return "process";
  if (/\b(kotisivu|site|website|wordpress)\b/i.test(n)) return stripTrailingPunctuation(text);
  return null;
}

function looksLikeClarificationPrompt(text: string): boolean {
  return /\b(mikä kohta jäi epäselväksi|which part felt unclear|which part was unclear)\b/i.test(
    String(text || "")
  );
}

function looksLikeClarificationRequest(text: string): boolean {
  return /\b(mitä tarkoitat|mitä sä selität|mita tarkoitat|mita sa selitat|what do you mean|häh|hah)\b/i.test(
    normalize(text)
  );
}

function looksLikeInformationSeeking(text: string): boolean {
  return /\b(kerro lisää|kuulla lisää|lisää tietoa|lisää infoa|haluan kuulla|haluaisin kuulla|voisitko avata|voitko avata|avaa tätä|selitä tarkemmin|selitä lisää|tell me more|more info|hear more|learn more|can you explain more|explain more|go deeper|before deciding|ensin lisää|ensin lisätietoa|haluan tietää lisää)\b/i.test(
    normalize(text)
  );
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

function previousAssistantAskedLocationQuestion(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw || !/[?？]/.test(raw)) return false;
  return /\b(missä|missa|missä päin|missa pain|millä alueella|milla alueella|where are you|which area|what area|what city|which city|location)\b/i.test(
    normalize(raw)
  );
}

function isOutcomeLikeBinaryQuestion(text: string): boolean {
  if (!/[?？]/.test(String(text || ""))) return false;
  return /\b(kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|onko|voisitko|sopisiko|kävisikö|kayvisiko|would you|do you want|are you interested|does that sound|want to|book|varata|tarkastus|inspection|demo|quote|arvio)\b/i.test(
    normalize(text)
  );
}

function isLocationLikeText(text: string): boolean {
  return /\b(missä|missa|alue|kaupunki|paikkakunta|location|city|area|region)\b/i.test(normalize(text));
}

function isTimingLikeText(text: string): boolean {
  return /\b(milloin|ajankohta|aika|päivä|paiva|viikko|week|when|date|time|timing|schedule|sopii|sopisi|works|availability)\b/i.test(
    normalize(text)
  );
}

function isContactLikeText(text: string): boolean {
  return /\b(sähköposti|sahkoposti|sposti|email|mail address|puhelin|numero|phone|number|contact|yhteystiedot|yhteystieto)\b/i.test(
    normalize(text)
  );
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

function looksLikeShortMeaningfulAnswer(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (extractContactInfo(raw).email || extractPhoneFromText(raw)) return false;
  if (looksLikeClarificationRequest(raw) || looksLikeInformationSeeking(raw)) return false;
  const words = normalize(raw).split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.length === 1) return (words[0] || "").length >= 4;
  if (words.length === 2) return true;
  return words.length >= 3;
}

function extractContactInfo(text: string): { email?: string; phone?: string; url?: string } {
  const emailMatch = String(text || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi);
  const urlMatch = String(text || "").match(/https?:\/\/[^\s)]+/i);
  const phone = extractPhoneFromText(text);
  return {
    email: emailMatch?.[0],
    phone: phone || undefined,
    url: urlMatch?.[0],
  };
}

function extractPhoneFromText(text: string): string | null {
  const match = String(text || "").match(/(?:\+?\d[\d\s().-]{6,}\d)/);
  return match?.[0] || null;
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function isValidPhone(value: string): boolean {
  const digits = String(value || "").replace(/[^\d+]/g, "");
  return digits.length >= 7;
}

function splitIntoSentences(text: string): string[] {
  return String(text || "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?。！？])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function getFirstSentence(text: string): string {
  return splitIntoSentences(text)[0] || "";
}

function endsWithQuestion(text: string): boolean {
  return /[?？]\s*$/.test(String(text || "").trim());
}

function ensureQuestion(text: string): string {
  return String(text || "").trim().replace(/[.?!。！？]+\s*$/g, "").trim() + "?";
}

function looksLikeDanglingSentenceFragment(text: string): boolean {
  const first = getFirstSentence(text);
  if (!first) return true;
  const normalized = normalize(first);
  if (!normalized) return true;
  if (normalized.length < 6) return true;
  return /^(siitä|mistä|mitä sä|what you|about what|from what)\b/i.test(normalized);
}

function normalizeSentenceEnding(text: string): string {
  const trimmed = String(text || "").trim();
  if (!trimmed) return trimmed;
  if (/[?？]\s*$/.test(trimmed)) return trimmed;
  return trimmed.replace(/[.。！!]+\s*$/g, "").trim() + ".";
}

function stripTrailingPunctuation(text: string): string {
  return String(text || "").trim().replace(/[.!?。！？,;:]+\s*$/g, "").trim();
}

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimOrNull(value: unknown): string | null {
  const trimmed = String(value || "").trim();
  return trimmed || null;
}

function normalizeId(value: string | null | undefined): string | null {
  const normalized = String(value || "").trim();
  return normalized || null;
}
