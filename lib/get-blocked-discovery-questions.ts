import type { SalesMemory } from "@/lib/extract-sales-memory";

export type DiscoveryFocusKey =
  | "goal"
  | "current_flow"
  | "pain_impact"
  | "decision_timeline"
  | "preferences"
  | "constraints";

export function getBlockedDiscoveryQuestions(memory: SalesMemory | null | undefined): {
  blockedFocuses: DiscoveryFocusKey[];
  blockedQuestionHints: string[];
} {
  const blockedFocuses: DiscoveryFocusKey[] = [];
  const blockedQuestionHints: string[] = [];
  const m = memory || {};

  if (m.goal) {
    blockedFocuses.push("goal");
    blockedQuestionHints.push(
      "Do not ask the user's main goal again. FORBIDDEN: “Mikä on tavoitteesi?”, “Mitä haluaisit saavuttaa?”, generic “tarpeet” — advance the thread instead."
    );
  }
  if (m.currentMethod) {
    blockedFocuses.push("current_flow");
    blockedQuestionHints.push("Do not ask current method/process again.");
  }
  if (m.painPoint) {
    blockedFocuses.push("pain_impact");
    blockedQuestionHints.push(
      "Do not ask generic pain-point question again. FORBIDDEN broad repeats: goal/tarve/tavoite framing like “Mikä on tavoitteesi?”, “Mitä haluaisit saavuttaa?”, “Onko sinulla erityisiä tarpeita?”, “miten tämä auttaa tavoitteissasi”, “would this help with your goals” — pain is already known; narrow, deepen, micro-commitment, or next step instead."
    );
  }
  if (m.urgency) {
    blockedFocuses.push("decision_timeline");
    blockedQuestionHints.push("Do not ask timeline urgency again.");
  }
  if (m.useCase || m.preferredOutcome) {
    blockedFocuses.push("preferences");
    blockedQuestionHints.push("Do not ask broad preference/use-case question again.");
  }

  if (m.leadCaptured) {
    blockedQuestionHints.push(
      "Lead already captured: do not ask for the same email again; do not restart a generic sales pitch (extra pricing info, random “anything else?”, or a fresh demo offer) unless the user asks a new question."
    );
  }

  return { blockedFocuses, blockedQuestionHints };
}
