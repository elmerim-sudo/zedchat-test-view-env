import { inferBuyingStage, type BuyingStage } from "@/lib/infer-buying-stage";

export type SalesMemory = {
  goal?: string;
  useCase?: string;
  painPoint?: string;
  currentMethod?: string;
  urgency?: string;
  budgetSignal?: string;
  preferredOutcome?: string;
  objections?: string[];
  buyingStage?: BuyingStage;
  lastMeaningfulUserFact?: string;
  /** Lead flow: contact details were saved for this conversation. */
  leadCaptured?: boolean;
  leadCaptureEmail?: string;
  /** e.g. demo / assessment / mapping — usually mirrors lead magnet. */
  requestedLeadType?: string;
  requestedOffer?: string;
  /** Short honest next step the assistant should stick to. */
  nextStepPromised?: string;
  /** Lead-mode configured questions: answers keyed by question id. */
  leadQuestionAnswers?: Record<string, string>;
  /** Which configured question we expect an answer for (set after assistant asked it). */
  currentLeadQuestionId?: string;
  leadQuestionFlowCompleted?: boolean;
  leadQuestionsAsked?: string[];
  /**
   * When true, configured lead-question strict flow may run (not on pure greeting / before rapport).
   */
  leadQuestionFlowUnlocked?: boolean;
  /** User declined a configured step (e.g. demo) — pause strict flow until explicit interest resumes. */
  leadQuestionFlowPaused?: boolean;
  /** Configured questions are done and the assistant is waiting for email/phone on the next user turn. */
  awaitingLeadContactCapture?: boolean;
  /** User sent substantive non–pure-info content (unlocks configured lead flow with explicit interest path). */
  discoveryEngaged?: boolean;
  /** User said yes after a micro-commitment check — helps unlock strict flow with lower certainty bar. */
  microCommitmentAffirmed?: boolean;
  /**
   * Count of substantive, non–pure-info user turns that narrow fit/context (cross-industry).
   * Used to avoid verbal/widget CTA on the first concrete situation signal alone.
   */
  concreteFitDepth?: number;
};

function clean(value: unknown, maxLength = 220) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function normalize(text: string): string {
  return clean(text, 1200)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractClauseAfter(raw: string, regex: RegExp, maxLength = 220) {
  const match = raw.match(regex);
  if (!match?.[1]) return undefined;
  return clean(match[1], maxLength);
}

function pickObjection(text: string) {
  const n = normalize(text);
  if (/\b(ei vielä|not yet|myöhemmin|later)\b/.test(n)) return "timing hesitation";
  if (/\b(en tiedä|not sure|ehkä|maybe)\b/.test(n)) return "uncertain fit";
  if (/\b(liian kallis|kallis|too expensive)\b/.test(n)) return "price concern";
  if (/\b(en tarvitse|no need)\b/.test(n)) return "low perceived need";
  return undefined;
}

function isMeaningful(value: string | undefined) {
  if (!value) return false;
  const n = normalize(value);
  if (n.length < 4) return false;
  return !/^(ehkä|maybe|en tiedä|not sure|ok|joo|kyllä|yes)$/i.test(n);
}

function chooseBetter(existing?: string, incoming?: string) {
  if (!isMeaningful(incoming)) return existing;
  if (!isMeaningful(existing)) return incoming;
  return incoming!.length >= existing!.length ? incoming : existing;
}

export function extractSalesMemoryCandidate(params: {
  lastUserMessage: string;
  recentUserMessages: string[];
  previousMemory?: SalesMemory;
}): Partial<SalesMemory> {
  const last = clean(params.lastUserMessage, 600);
  const recentText = clean(params.recentUserMessages.join(" | "), 1800);
  const signalText = `${recentText} | ${last}`;
  const n = normalize(signalText);
  const candidate: Partial<SalesMemory> = {};

  const goal =
    extractClauseAfter(last, /(?:haluan|want to|tavoite(?:ena)? on|goal is)\s+(.{4,220})/i) ||
    (/\b(liid|lead|myynti|sales|varaus|booking|konversio)\b/.test(n)
      ? "Improve lead/sales outcomes"
      : undefined);
  if (goal) candidate.goal = goal;

  const useCase = extractClauseAfter(
    signalText,
    /(?:käyt(?:etään|össä)|we use this for|use case is|tarvitsen tätä)\s+(.{4,220})/i
  );
  if (useCase) candidate.useCase = useCase;

  const painPoint = extractClauseAfter(
    signalText,
    /(?:ongelma on|haaste on|problem is|pain point is|vie aikaa|takes too much time)\s+(.{0,220})/i
  );
  if (painPoint || /\b(vie aikaa|hidas|slow|liikaa manuaali|manual)\b/.test(n)) {
    candidate.painPoint = painPoint || "Current flow is slow/manual";
  }
  if (/\b(säästää\s+aikaa|säästää aikaa|ajansäästö|haluan\s+säästää\s+aikaa|ehkä\s+säästää)\b/.test(n)) {
    candidate.painPoint = candidate.painPoint || "Save time / reduce support workload";
  }
  if (/\b(haluan enemmän liidejä|enemmän liidejä|liidien keruu|tarvitsen liidejä)\b/.test(n)) {
    candidate.painPoint = candidate.painPoint || "Capture more leads / inbound";
  }
  if (
    /\b(yhteydenotto|yhteydenotot)\b.*\b(karkaa|kadota|hukku|väliin|jää)\b/i.test(n) ||
    /\bettei\b.*\bkarkaa\b/i.test(n)
  ) {
    candidate.painPoint = candidate.painPoint || "Inbound handoffs slipping / lost contacts";
  }
  if (
    /\b(kumpikin|molemmat)\b/.test(n) &&
    /\b(aikaa|liid|ajansääst|asiakaspalvelu|myynti)\b/.test(n)
  ) {
    candidate.painPoint = candidate.painPoint || "Both time pressure and lead capture";
  }
  if (/\b(ei (ole|oo) (nykyistä )?ratkais|ei mitään järjestelmää|ei oo mitään tämmöistä)\b/.test(n)) {
    candidate.currentMethod = candidate.currentMethod || "No dedicated chat/support automation yet";
  }

  const currentMethod = extractClauseAfter(
    signalText,
    /(?:nyt meillä on|currently we use|tällä hetkellä|nykyään)\s+(.{4,220})/i
  );
  if (currentMethod) candidate.currentMethod = currentMethod;

  if (/\b(tällä viikolla|asap|heti|immediately|now)\b/.test(n)) candidate.urgency = "high";
  else if (/\b(ensi viikolla|this month|kuukauden aikana)\b/.test(n))
    candidate.urgency = "medium";
  else if (/\b(myöhemmin|later|not now|ei vielä)\b/.test(n)) candidate.urgency = "low";

  if (/\b(budjetti|budget|cheap|edull|halpa)\b/.test(n)) candidate.budgetSignal = "price_sensitive";
  else if (/\b(premium|paras|best quality|laatu)\b/.test(n))
    candidate.budgetSignal = "quality_first";
  else if (/\b(hinta|price|pricing)\b/.test(n)) candidate.budgetSignal = "price_inquiry";

  const preferredOutcome = extractClauseAfter(
    signalText,
    /(?:toivon että|haluan että|preferred outcome is|lopputulos)\s+(.{4,220})/i
  );
  if (preferredOutcome) candidate.preferredOutcome = preferredOutcome;

  const objection = pickObjection(signalText);
  if (objection) candidate.objections = [objection];

  candidate.buyingStage = inferBuyingStage({
    lastUserMessage: last,
    recentConversationText: recentText,
    previousStage: params.previousMemory?.buyingStage,
  });

  if (isMeaningful(last)) {
    candidate.lastMeaningfulUserFact = clean(last, 240);
  }

  return candidate;
}

export function mergeSalesMemory(existing: SalesMemory | null | undefined, incoming: Partial<SalesMemory>) {
  const current = existing || {};
  const merged: SalesMemory = {
    goal: chooseBetter(current.goal, incoming.goal),
    useCase: chooseBetter(current.useCase, incoming.useCase),
    painPoint: chooseBetter(current.painPoint, incoming.painPoint),
    currentMethod: chooseBetter(current.currentMethod, incoming.currentMethod),
    urgency: chooseBetter(current.urgency, incoming.urgency),
    budgetSignal: chooseBetter(current.budgetSignal, incoming.budgetSignal),
    preferredOutcome: chooseBetter(current.preferredOutcome, incoming.preferredOutcome),
    buyingStage: incoming.buyingStage || current.buyingStage || "browsing",
    lastMeaningfulUserFact: chooseBetter(
      current.lastMeaningfulUserFact,
      incoming.lastMeaningfulUserFact
    ),
    leadCaptured: Boolean(current.leadCaptured || incoming.leadCaptured),
    leadCaptureEmail:
      Object.prototype.hasOwnProperty.call(incoming, "leadCaptureEmail") &&
      String(incoming.leadCaptureEmail || "").trim()
        ? String(incoming.leadCaptureEmail).trim()
        : current.leadCaptureEmail || incoming.leadCaptureEmail,
    requestedLeadType: chooseBetter(current.requestedLeadType, incoming.requestedLeadType),
    requestedOffer: chooseBetter(current.requestedOffer, incoming.requestedOffer),
    nextStepPromised: current.nextStepPromised || incoming.nextStepPromised,
    leadQuestionAnswers: {
      ...(current.leadQuestionAnswers || {}),
      ...(incoming.leadQuestionAnswers || {}),
    },
    currentLeadQuestionId: Object.prototype.hasOwnProperty.call(
      incoming,
      "currentLeadQuestionId"
    )
      ? incoming.currentLeadQuestionId
      : current.currentLeadQuestionId,
    leadQuestionFlowCompleted: Object.prototype.hasOwnProperty.call(
      incoming,
      "leadQuestionFlowCompleted"
    )
      ? Boolean(incoming.leadQuestionFlowCompleted)
      : Boolean(current.leadQuestionFlowCompleted),
    leadQuestionsAsked: incoming.leadQuestionsAsked ?? current.leadQuestionsAsked,
    leadQuestionFlowUnlocked: Object.prototype.hasOwnProperty.call(
      incoming,
      "leadQuestionFlowUnlocked"
    )
      ? Boolean(incoming.leadQuestionFlowUnlocked)
      : Boolean(current.leadQuestionFlowUnlocked),
    discoveryEngaged: Object.prototype.hasOwnProperty.call(incoming, "discoveryEngaged")
      ? Boolean(incoming.discoveryEngaged)
      : Boolean(current.discoveryEngaged),
    leadQuestionFlowPaused: Object.prototype.hasOwnProperty.call(
      incoming,
      "leadQuestionFlowPaused"
    )
      ? Boolean(incoming.leadQuestionFlowPaused)
      : Boolean(current.leadQuestionFlowPaused),
    awaitingLeadContactCapture: Object.prototype.hasOwnProperty.call(
      incoming,
      "awaitingLeadContactCapture"
    )
      ? Boolean(incoming.awaitingLeadContactCapture)
      : Boolean(current.awaitingLeadContactCapture),
    microCommitmentAffirmed: Object.prototype.hasOwnProperty.call(
      incoming,
      "microCommitmentAffirmed"
    )
      ? Boolean(incoming.microCommitmentAffirmed)
      : Boolean(current.microCommitmentAffirmed),
    concreteFitDepth: Object.prototype.hasOwnProperty.call(incoming, "concreteFitDepth")
      ? Math.max(0, Math.min(20, Number(incoming.concreteFitDepth) || 0))
      : current.concreteFitDepth,
  };

  const objectionSet = new Set<string>();
  for (const item of current.objections || []) {
    const value = clean(item, 120);
    if (value) objectionSet.add(value);
  }
  for (const item of incoming.objections || []) {
    const value = clean(item, 120);
    if (value) objectionSet.add(value);
  }
  merged.objections = Array.from(objectionSet).slice(0, 6);

  return merged;
}

export function parseSalesMemory(value: unknown): SalesMemory {
  if (!value) return {};
  if (typeof value === "object") return value as SalesMemory;
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as SalesMemory) : {};
  } catch {
    return {};
  }
}
