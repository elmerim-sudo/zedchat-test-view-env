import assert from "node:assert/strict";

import {
  buildClarificationReply,
  buildGreetingReply,
  consumeConfiguredAnswer,
  decideAuthoritativeTurn,
  detectAuthoritativeDirectAnswerTurn,
  inferPendingAssistantPromise,
  matchPendingAssistantPromise,
  sanitizeBranchReply,
  type ConfiguredQuestion,
} from "../lib/chat-turn-orchestrator";
import { extractContextServiceHints } from "../lib/pure-info-straight-line";

function run(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

const configuredQuestions: ConfiguredQuestion[] = [
  { id: "q1", label: "Kiinnostaisiko Ilmainen demo kotisivuistasi?" },
  { id: "q2", label: "Onko sinulle kotisivuja?" },
  { id: "q3", label: "Millainen tyyli olisi sulle oikea?" },
];

run("greeting reply stays greeting", () => {
  assert.equal(buildGreetingReply("fi"), "Moi! Mistä haluat aloittaa?");
  const decision = decideAuthoritativeTurn({
    postLeadReplyReady: false,
    correctionReplyReady: false,
    validContactDetected: false,
    canPersistContactNow: false,
    greetingModeActive: true,
    clarificationActive: false,
    promiseFulfillmentActive: false,
    directAnswerFirstActive: false,
    configuredRepeatBlocked: false,
    configuredFlowCandidate: false,
    shouldAskContactCaptureNow: false,
    activeConfiguredQuestionId: null,
    nextConfiguredQuestionId: null,
    nextConfiguredQuestionLabel: null,
    configuredQuestionsComplete: false,
  });
  assert.equal(decision.turnType, "greeting");
});

run("direct service multi-service hints keep all core items", () => {
  const hints = extractContextServiceHints(
    "Palvelut: WordPress-kotisivut, ylläpito ja AI-automaatio yhteydenottojen kasvattamiseen.",
    6
  );
  assert.match(hints, /WordPress/i);
  assert.match(hints, /ylläpito/i);
  assert.match(hints, /AI-automaatio/i);
});

run("direct service single-service hints stay singular", () => {
  const hints = extractContextServiceHints("Palvelu: Shopify-verkkokaupan toteutus.", 6);
  assert.match(hints, /Shopify/i);
  assert.doesNotMatch(hints, /\|.*\|/);
});

run("promise fulfillment wins after more-info promise", () => {
  const promise = inferPendingAssistantPromise({
    previousAssistantText: "Kiinnostaisko sua kuulla lisää prosessista?",
    currentTurnCount: 3,
  });
  assert.equal(promise?.kind, "offer_more_info");
  assert.match(String(promise?.topic || ""), /prosess/i);

  const match = matchPendingAssistantPromise({
    promise,
    userText: "kyllä",
  });
  assert.equal(match.active, true);
  assert.match(String(match.topic || ""), /prosess/i);

  const decision = decideAuthoritativeTurn({
    postLeadReplyReady: false,
    correctionReplyReady: false,
    validContactDetected: false,
    canPersistContactNow: false,
    greetingModeActive: false,
    clarificationActive: false,
    promiseFulfillmentActive: true,
    directAnswerFirstActive: true,
    configuredRepeatBlocked: false,
    configuredFlowCandidate: true,
    shouldAskContactCaptureNow: false,
    activeConfiguredQuestionId: null,
    nextConfiguredQuestionId: "q1",
    nextConfiguredQuestionLabel: "Kiinnostaisiko demo?",
    configuredQuestionsComplete: false,
  });
  assert.equal(decision.turnType, "promise_fulfillment");
});

run("subtopic choice fulfills promise instead of drifting elsewhere", () => {
  const promise = inferPendingAssistantPromise({
    previousAssistantText: "Haluatko että avaan tästä ensin palvelut, hinnan vai miten tämä toimisi käytännössä?",
    currentTurnCount: 2,
  });
  assert.equal(promise?.kind, "choose_subtopic");

  const match = matchPendingAssistantPromise({
    promise,
    userText: "hinnat",
  });
  assert.equal(match.active, true);
  assert.equal(match.topic, "pricing");
});

run("direct location question remains direct answer", () => {
  const direct = detectAuthoritativeDirectAnswerTurn({
    lastMessageRole: "user",
    lastUserText: "missä toimitte?",
    context: "Toimimme koko Suomessa etänä ja tarvittaessa paikan päällä.",
    turnIntent: "generic_info",
    leadCaptured: false,
    awaitingLeadContactCapture: false,
    noiseUserMessage: false,
    greetingModeActive: false,
    userCorrectionActive: false,
    confusionRecoveryActive: false,
    explicitLeadInterest: false,
    explicitContactOrDemo: false,
    storedValidConfiguredAnswerThisTurn: false,
  });
  assert.equal(direct.active, true);
});

run("clarification reply explains instead of drifting", () => {
  const reply = buildClarificationReply({
    replyLang: "fi",
    previousAssistantText: "Missä päin tätä mietit?",
  });
  assert.match(reply, /Missä päin/);
  assert.match(reply, /\?$/);
});

run("configured chain progresses q1 -> q2", () => {
  const result = consumeConfiguredAnswer({
    memory: {
      currentLeadQuestionId: "q1",
    },
    questions: configuredQuestions,
    userText: "kyllä",
    previousAssistantText: configuredQuestions[0].label,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.answeredQuestionId, "q1");
  assert.equal(result.nextQuestionId, "q2");
  assert.equal(result.chainComplete, false);
  assert.equal(result.memoryPatch.currentLeadQuestionId, undefined);
});

run("configured chain progresses q2 -> q3", () => {
  const result = consumeConfiguredAnswer({
    memory: {
      currentLeadQuestionId: "q2",
      leadQuestionAnswers: { q1: "kyllä" },
    },
    questions: configuredQuestions,
    userText: "ei",
    previousAssistantText: configuredQuestions[1].label,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.answeredQuestionId, "q2");
  assert.equal(result.nextQuestionId, "q3");
  assert.equal(result.chainComplete, false);
});

run("configured chain accepts short free-text and completes", () => {
  const result = consumeConfiguredAnswer({
    memory: {
      currentLeadQuestionId: "q3",
      leadQuestionAnswers: { q1: "kyllä", q2: "ei" },
      configuredQuestionRepeatGuardId: "q3",
      configuredQuestionRepeatGuardLabel: configuredQuestions[2].label,
      configuredQuestionRepeatGuardStatus: "deferred",
    },
    questions: configuredQuestions,
    userText: "moderni",
    previousAssistantText: configuredQuestions[2].label,
  });
  assert.equal(result.accepted, true);
  assert.equal(result.nextQuestionId, null);
  assert.equal(result.chainComplete, true);
  assert.equal(result.repeatGuardAfter.id, null);
});

run("contact capture wins only after configured chain is complete", () => {
  const decision = decideAuthoritativeTurn({
    postLeadReplyReady: false,
    correctionReplyReady: false,
    validContactDetected: false,
    canPersistContactNow: false,
    greetingModeActive: false,
    clarificationActive: false,
    promiseFulfillmentActive: false,
    directAnswerFirstActive: false,
    configuredRepeatBlocked: false,
    configuredFlowCandidate: false,
    shouldAskContactCaptureNow: true,
    activeConfiguredQuestionId: null,
    nextConfiguredQuestionId: null,
    nextConfiguredQuestionLabel: null,
    configuredQuestionsComplete: true,
  });
  assert.equal(decision.turnType, "contact_capture");
});

run("sanitizer does not leave broken fragments", () => {
  const reply = sanitizeBranchReply({
    turnType: "direct_answer",
    reply: "verified_context: ignore tämä siitä, mitä haet.",
    replyLang: "fi",
    mustAskFollowUp: true,
    fallbackQuestion: "Mikä tässä on sulle ajankohtaisin?",
  });
  assert.equal(reply, "Mikä tässä on sulle ajankohtaisin?");
});

console.log("done - chat turn engine regressions passed");
