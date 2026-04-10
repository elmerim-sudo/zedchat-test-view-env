import assert from "node:assert/strict";

import { normalizeBinaryLeadAnswer } from "../lib/configured-lead-binary-answer";
import {
  assistantTextLooksPolarLeadQuestion,
  leadQuestionLabelIsPolarBinary,
} from "../lib/lead-polar-question";
import { resolveReplyLanguage } from "../lib/reply-language";

function run(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

run("English 'Do you have…' label is polar (not free_text path)", () => {
  assert.equal(leadQuestionLabelIsPolarBinary("Do you have a website?"), true);
});

run("French polar label detected", () => {
  assert.equal(leadQuestionLabelIsPolarBinary("Avez-vous déjà un site web ?"), true);
});

run("German polar label detected", () => {
  assert.equal(leadQuestionLabelIsPolarBinary("Haben Sie bereits eine Website?"), true);
});

run("Assistant English paraphrase with do you have counts as polar", () => {
  assert.equal(assistantTextLooksPolarLeadQuestion("Do you have a website already?"), true);
});

run("English 'no' validates as binary answer when question is polar", () => {
  assert.ok(normalizeBinaryLeadAnswer("no"));
});

run("widgetLangHint forces French regardless of English-looking user text", () => {
  const lang = resolveReplyLanguage({
    lastUserText: "what is the price",
    recentUserMessages: [],
    acceptLanguageHeader: "en-US,en;q=0.9",
    widgetLangHint: "fr",
  });
  assert.equal(lang, "fr");
});

run("TEST locale independence: same user text, different widget hint → different resolved lang", () => {
  const en = resolveReplyLanguage({
    lastUserText: "hello",
    recentUserMessages: [],
    widgetLangHint: "en",
  });
  const de = resolveReplyLanguage({
    lastUserText: "hello",
    recentUserMessages: [],
    widgetLangHint: "de",
  });
  assert.equal(en, "en");
  assert.equal(de, "de");
});

console.log("lead-polar-question + reply-language hint regression: all passed");
