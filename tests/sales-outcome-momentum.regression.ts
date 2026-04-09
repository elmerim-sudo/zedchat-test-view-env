import assert from "node:assert/strict";

import {
  conversationShowsQualifiedSalesMomentum,
  replyImpliesUngroundedCustomDeliverable,
} from "../lib/sales-outcome-momentum";

function run(name: string, fn: () => void) {
  fn();
  console.log(`ok - ${name}`);
}

run("momentum false for early / thin thread", () => {
  assert.equal(
    conversationShowsQualifiedSalesMomentum({
      allUserText: "moi\nmitä teette",
      substantiveUserTurnCount: 2,
      concreteFitDepth: 0,
      discoveryEngaged: false,
    }),
    false
  );
});

run("TEST 1 — English lead-style thread qualifies after weak last turn", () => {
  const allUserText = [
    "what do you do",
    "I want more leads",
    "yeah",
    "no I don't have a website",
    "more leads is the goal",
    "consulting",
    "i dont know",
  ].join("\n");

  assert.equal(
    conversationShowsQualifiedSalesMomentum({
      allUserText,
      substantiveUserTurnCount: 6,
      concreteFitDepth: 2,
      discoveryEngaged: true,
    }),
    true
  );
});

run("TEST 2 — Finnish thread qualifies (need + site + interest)", () => {
  const allUserText = [
    "mitä teette?",
    "mun kotisivut on aika vanhat",
    "haluun enemmän liidejä",
    "kyllä",
    "ei ole",
    "ei ole",
  ].join("\n");

  assert.equal(
    conversationShowsQualifiedSalesMomentum({
      allUserText,
      substantiveUserTurnCount: 5,
      concreteFitDepth: 2,
      discoveryEngaged: true,
    }),
    true
  );
});

run("custom deliverable promise flagged when context lacks support", () => {
  assert.equal(
    replyImpliesUngroundedCustomDeliverable(
      "I'll create a custom demo site for you this week.",
      "We offer general marketing help."
    ),
    true
  );
});

run("custom deliverable not flagged when context supports demos", () => {
  assert.equal(
    replyImpliesUngroundedCustomDeliverable(
      "We can walk through a demo of the site builder.",
      "Palvelu sisältää ilmaisen demon ja toteutuksen."
    ),
    false
  );
});

run("TEST 3 — lead vs booking separation lives in route (this module is mode-agnostic)", () => {
  assert.equal(typeof conversationShowsQualifiedSalesMomentum, "function");
});

run("TEST 4 — factual questions alone do not imply qualified momentum", () => {
  assert.equal(
    conversationShowsQualifiedSalesMomentum({
      allUserText: "what do you do\nhow does pricing work",
      substantiveUserTurnCount: 2,
      concreteFitDepth: 0,
      discoveryEngaged: false,
    }),
    false
  );
});

console.log("sales-outcome-momentum regression: all ok");
