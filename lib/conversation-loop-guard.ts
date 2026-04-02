/**
 * Anti-loop helpers: once pain/goal is clear, stop rotating generic discovery questions.
 * Prompt + gating only — no DB.
 */

import type { ReplyMode } from "@/lib/reply-mode";
import type { SalesMemory } from "@/lib/extract-sales-memory";

function norm(s: string): string {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when memory or latest user text already states a concrete pain/goal lane. */
export function inferPainOrGoalLockedInMemory(
  m: SalesMemory | null | undefined,
  lastUserText: string
): boolean {
  const mem = m || {};
  if (mem.painPoint && String(mem.painPoint).trim().length > 4) return true;
  if (mem.goal && String(mem.goal).trim().length > 4) return true;
  const t = norm(lastUserText);
  if (t.length < 6) return false;
  if (
    /\b(säästää\s+aikaa|säästää aikaa|ajansäästö|aikaa kuluu|vie (liikaa )?aikaa|asiakaspalvelu vie|haluan\s+enemmän\s+liid|enemmän liidejä|liidien keruu|ei (ole|oo) (nykyistä )?ratkais|ei mitään järjestelmää|ei oo mitään)\b/i.test(
      t
    )
  ) {
    return true;
  }
  if (/\b(kumpikin|molemmat)\b/.test(t)) {
    if (/\b(aikaa|liid|ajansääst|myynti|asiakaspalvelu|kysym)\b/i.test(t)) return true;
  }
  return (
    /\b(save time|more leads|support workload|manual work|repeat questions)\b/i.test(t) ||
    (/\bboth\b/.test(t) && /\b(time|lead)\b/i.test(t))
  );
}

export type LoopRiskLevel = "none" | "low" | "medium" | "high";

export function detectConversationLoopRisk(params: {
  salesMemory: SalesMemory;
  lastUserText: string;
  userTurnCount: number;
  replyMode: ReplyMode;
  microCommitmentAffirmed: boolean;
}): { level: LoopRiskLevel; reason: string } {
  const locked = inferPainOrGoalLockedInMemory(params.salesMemory, params.lastUserText);
  const inCycle =
    params.replyMode === "certainty_build" || params.replyMode === "discovery";

  if (
    inCycle &&
    locked &&
    params.userTurnCount >= 5 &&
    !params.microCommitmentAffirmed
  ) {
    return { level: "high", reason: "pain_locked_many_turns_no_micro_yes" };
  }
  if (inCycle && locked && params.userTurnCount >= 4 && !params.microCommitmentAffirmed) {
    return { level: "medium", reason: "pain_locked_repeated_certainty_cycle" };
  }
  if (inCycle && locked && params.userTurnCount >= 3) {
    return { level: "low", reason: "pain_locked_watch_generic_questions" };
  }
  return { level: "none", reason: "no_loop_pattern" };
}

/**
 * When true, do not feed another rotating concrete_discovery question — move to micro-commitment or strict lead.
 */
export function shouldAdvanceInsteadOfAskAnotherDiscovery(params: {
  salesMemory: SalesMemory;
  lastUserText: string;
  userTurnCount: number;
  replyMode: ReplyMode;
}): { advance: boolean; reason: string } {
  if (params.replyMode !== "certainty_build" && params.replyMode !== "discovery") {
    return { advance: false, reason: "not_discovery_like_mode" };
  }
  const locked = inferPainOrGoalLockedInMemory(params.salesMemory, params.lastUserText);
  if (!locked) return { advance: false, reason: "pain_goal_not_locked" };
  if (params.userTurnCount >= 3) {
    return { advance: true, reason: "pain_locked_turn_gte_3_advance_line" };
  }
  return { advance: false, reason: "early_thread_allow_one_narrow_step" };
}
