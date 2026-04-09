import assert from "node:assert/strict";

import { normalizeBinaryLeadAnswer } from "../lib/configured-lead-binary-answer";
import {
  getActiveLeadQuestions,
  isLeadQuestionFlowComplete,
  normalizeLeadQuestionsPayload,
  type LeadQuestion,
} from "../lib/lead-questions";
import type { LoadedChatbotSalesConfig } from "../lib/load-chatbot-sales-config";

function run(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

run("binary normalize accepts elaborated Finnish no (ei ole)", () => {
  assert.equal(normalizeBinaryLeadAnswer("ei ole"), "ei ole");
});

run("binary normalize accepts colloquial Finnish no (ei oo)", () => {
  assert.equal(normalizeBinaryLeadAnswer("ei oo"), "ei oo");
});

run("binary normalize accepts elaborated yes (kyllä kiitos)", () => {
  assert.equal(normalizeBinaryLeadAnswer("kyllä kiitos"), "kyllä kiitos");
});

run("binary normalize rejects questions", () => {
  assert.equal(normalizeBinaryLeadAnswer("ei ole?"), null);
});

run("binary normalize rejects very long negative ramble", () => {
  const long =
    "ei koska minulla ei ole aikaa enkä halua ostaa mitään nyt ja haluan vain tietää kaiken ensin";
  assert.ok(long.length > 72);
  assert.equal(normalizeBinaryLeadAnswer(long), null);
});

function makeLeadConfig(questions: LeadQuestion[]): LoadedChatbotSalesConfig {
  return {
    enabled: true,
    mode: "lead",
    leadFollowupMethod: "manual_email",
    leadQuestionsEnabled: true,
    leadQuestions: questions,
  };
}

run("TEST1 two configured questions third empty → active list is two", () => {
  const raw = [
    { id: "q1", label: "Haluaisitko Ilmainen demo?", enabled: true },
    { id: "q2", label: "Onko sinulla kotisivuja?", enabled: true },
    { id: "q3", label: "", enabled: true },
  ];
  const qs = normalizeLeadQuestionsPayload(raw);
  assert.equal(qs.length, 2);
  const cfg = makeLeadConfig(qs);
  const active = getActiveLeadQuestions(cfg);
  assert.equal(active.length, 2);
  assert.equal(active[0]?.id, "q1");
  assert.equal(active[1]?.id, "q2");
});

run("TEST1 after Q1+Q2 binary answers flow complete → email capture gate", () => {
  const raw = [
    { id: "q1", label: "Haluaisitko Ilmainen demo?", enabled: true },
    { id: "q2", label: "Onko sinulla kotisivuja?", enabled: true },
    { id: "q3", label: "", enabled: true },
  ];
  const qs = normalizeLeadQuestionsPayload(raw);
  const answers = {
    q1: normalizeBinaryLeadAnswer("kyllä")!,
    q2: normalizeBinaryLeadAnswer("ei ole")!,
  };
  assert.equal(isLeadQuestionFlowComplete(qs, answers), true);
});

run("TEST2 one configured question rest empty → complete after one answer", () => {
  const raw = [
    { id: "q1", label: "Haluaisitko demo?", enabled: true },
    { id: "q2", label: "", enabled: true },
    { id: "q3", label: "", enabled: true },
  ];
  const qs = normalizeLeadQuestionsPayload(raw);
  assert.equal(qs.length, 1);
  assert.equal(
    isLeadQuestionFlowComplete(qs, { q1: normalizeBinaryLeadAnswer("joo")! }),
    true
  );
});

run("TEST3 three non-empty questions → need three answers", () => {
  const raw = [
    { id: "q1", label: "Q1?", enabled: true },
    { id: "q2", label: "Q2?", enabled: true },
    { id: "q3", label: "Q3?", enabled: true },
  ];
  const qs = normalizeLeadQuestionsPayload(raw);
  assert.equal(qs.length, 3);
  assert.equal(
    isLeadQuestionFlowComplete(qs, { q1: "a", q2: "b" }),
    false
  );
  assert.equal(
    isLeadQuestionFlowComplete(qs, { q1: "a", q2: "b", q3: "c" }),
    true
  );
});

console.log("configured-lead-binary-answers regression: all passed");
