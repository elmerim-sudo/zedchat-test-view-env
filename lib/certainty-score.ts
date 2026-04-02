import type { ReplyMode } from "@/lib/reply-mode";
import type { SalesMemory } from "@/lib/extract-sales-memory";

export type ThreeTensCertainty = {
  solutionCertainty: 0 | 1 | 2 | 3;
  guideCertainty: 0 | 1 | 2 | 3;
  companyCertainty: 0 | 1 | 2 | 3;
  total: number;
  summary: string;
};

function clamp3(n: number): 0 | 1 | 2 | 3 {
  return Math.max(0, Math.min(3, Math.round(n))) as 0 | 1 | 2 | 3;
}

/**
 * Lightweight per-request “three tens” style score (never shown to end users).
 * Deterministic heuristics only — no DB.
 */
export function computeThreeTensCertainty(params: {
  salesMemory: SalesMemory;
  retrievalConfidenceLevel: "strong" | "weak";
  discoveryEngaged: boolean;
  explicitLeadInterest: boolean;
  meaningfulLeadInterest: boolean;
  userTurnCount: number;
  replyMode: ReplyMode;
  verifiedContextLength: number;
}): ThreeTensCertainty {
  const m = params.salesMemory;
  const microOk = Boolean(m.microCommitmentAffirmed);
  const hasFitSignal = Boolean(
    (m.goal && String(m.goal).trim().length > 3) ||
      (m.useCase && String(m.useCase).trim().length > 3) ||
      (m.painPoint && String(m.painPoint).trim().length > 3) ||
      (m.currentMethod && String(m.currentMethod).trim().length > 3)
  );

  let sol = 0;
  if (params.discoveryEngaged || params.explicitLeadInterest || params.meaningfulLeadInterest) {
    sol += 1;
  }
  if (microOk) sol += 1;
  if (hasFitSignal) sol += 1;
  if (params.userTurnCount >= 3) sol += 1;
  if (m.buyingStage === "evaluating" || m.buyingStage === "ready") sol += 1;
  const solutionCertainty = clamp3(sol);

  let guide = 0;
  if (params.userTurnCount >= 2) guide += 1;
  if (
    params.replyMode !== "user_correction" &&
    params.replyMode !== "confusion_recovery" &&
    params.replyMode !== "greeting"
  ) {
    guide += 1;
  }
  if (params.discoveryEngaged) guide += 1;
  if (params.userTurnCount >= 4) guide += 1;
  const guideCertainty = clamp3(guide);

  let comp = 0;
  if (params.retrievalConfidenceLevel === "strong") comp += 2;
  else comp += 1;
  if (params.verifiedContextLength > 220) comp += 1;
  if (m.buyingStage === "evaluating" || m.buyingStage === "ready") comp += 1;
  const companyCertainty = clamp3(comp);

  const total = solutionCertainty + guideCertainty + companyCertainty;
  const summary = `sol=${solutionCertainty} guide=${guideCertainty} co=${companyCertainty} total=${total}/9`;

  return { solutionCertainty, guideCertainty, companyCertainty, total, summary };
}
