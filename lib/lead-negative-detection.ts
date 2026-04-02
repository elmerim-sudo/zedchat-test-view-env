import type { SalesMemory } from "@/lib/extract-sales-memory";
import { getNextConfiguredLeadQuestion, type LeadQuestion } from "@/lib/lead-questions";
import { isSoftCtaDeferral } from "@/lib/sales-continuity";

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normCompact(text: string): string {
  return norm(text)
    .replace(/\s+/g, "")
    .replace(/([a-zåäö])\1+/gi, "$1");
}

function previousAssistantAskedAlignedConfiguredStep(previousAssistantText: string, nextQuestion: LeadQuestion): boolean {
  const assistant = String(previousAssistantText || "").trim();
  const label = String(nextQuestion?.label || "").trim();
  if (!assistant || !label) return false;

  const assistantNorm = norm(assistant);
  const labelNorm = norm(label);
  const assistantLoose = normCompact(assistant);
  const labelLoose = normCompact(label);

  if (labelNorm && assistantNorm.includes(labelNorm)) return true;
  if (labelLoose && assistantLoose.includes(labelLoose)) return true;

  if (
    /[?？]/.test(assistant) &&
    /^(haluaisitko|kiinnostaisiko|kiinostaako|onko|sopisiko|voisitko|would you like|are you interested|do you want|want to)\b/i.test(
      labelNorm
    ) &&
    /\b(haluaisitko|kiinnostaisiko|kiinostaako|onko|sopisiko|voisitko|would you like|are you interested|do you want|want to|book|demo|inspection|quote|tarkastus|arvio|kartoitus)\b/i.test(
      assistantNorm
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Clear "no" to the current configured lead step (demo ask, etc.) — not uncertainty ("en tiedä").
 * Used to pause strict flow instead of storing "en" as an answer and advancing.
 */
export function isNegativeReplyToLeadStep(text: string): boolean {
  const raw = String(text || "").trim();
  if (raw.length < 2 || raw.length > 96) return false;

  const t = norm(text);
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 8) return false;

  if (isSoftCtaDeferral(text)) {
    return false;
  }

  if (/^(en tiedä|en tiiä|en ole varma|en oo varma|not sure|i don'?t know|idk)\b/i.test(t)) {
    return false;
  }

  return (
    /^(ei|ei\.|en|en halua|en haluu|ei kiitos|ei kiinnosta|ei oo kiinnosta|ei oo|eipä|eikä)\b/i.test(
      t
    ) ||
    /^(no|nope|nah|no thanks|not interested)\b/i.test(t) ||
    /^ei\s*$/i.test(t) ||
    /^en\s*$/i.test(t)
  );
}

/**
 * True when the user is declining the active configured lead question (not a correction / confusion).
 */
export function userDeclinedCurrentLeadStep(params: {
  lastUserText: string;
  salesMemory: SalesMemory;
  gateActive: boolean;
  activeQs: LeadQuestion[];
  messages: Array<{ role?: string; content?: unknown }>;
  skipBecauseCorrectionOrConfusion: boolean;
}): boolean {
  if (params.skipBecauseCorrectionOrConfusion) return false;
  if (!params.gateActive || !params.salesMemory.leadQuestionFlowUnlocked) return false;
  if (!isNegativeReplyToLeadStep(params.lastUserText)) return false;

  if (params.salesMemory.currentLeadQuestionId) return true;

  const next = getNextConfiguredLeadQuestion(params.activeQs, params.salesMemory);
  if (!next) return false;

  const prev = params.messages[params.messages.length - 2];
  if (prev?.role !== "assistant") return false;

  return previousAssistantAskedAlignedConfiguredStep(String(prev.content || ""), next);
}
