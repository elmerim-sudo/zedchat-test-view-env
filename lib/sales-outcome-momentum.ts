/**
 * Conversation-level sales momentum (not single-turn keywords).
 * Used only to avoid stalling when the last user message is weak ("i don't know", short ack)
 * but the thread already shows need + interest + light qualification.
 */

export type SalesMomentumInput = {
  /** Lowercased concatenation of all user messages in order. */
  allUserText: string;
  substantiveUserTurnCount: number;
  concreteFitDepth?: number;
  discoveryEngaged?: boolean;
};

function countMomentumDimensions(text: string): number {
  const t = String(text || "").toLowerCase();
  let dims = 0;

  if (
    /\b(lead|leads|liid\w*|konversio|conversion|yhteydenotto|yhteydenotot|inquiry|inquiries|customers|clients|asiakkaat|traffic|kasvu|growth|more business)\b/i.test(
      t
    )
  ) {
    dims++;
  }

  if (
    /\b(website|web site|kotisivu|kotisivut|sivusto|sivut|no website|ei sivu|ei oo|ei ole|vanha|vanhat|old site|uudet sivut|remontti sivu)\b/i.test(
      t
    )
  ) {
    dims++;
  }

  if (
    /\b(demo|esittely|trial|ilmainen|free|haluan|haluun|want|need|tarvitsen|auta|help|kiinnost|interested|yeah|yes|yep|sure|ok|okei|kyllä|kylla|joo|juu)\b/i.test(
      t
    )
  ) {
    dims++;
  }

  if (
    /\b(consulting|konsult|agency|toimisto|yritys|business|yrittäjä|startup|toimiala|industry|b2b|freelance|palvelu)\b/i.test(
      t
    )
  ) {
    dims++;
  }

  return dims;
}

/**
 * True when the thread shows enough commercial momentum to advance configured lead / outcome
 * even if the latest turn alone would fail single-turn readiness gates.
 */
export function conversationShowsQualifiedSalesMomentum(params: SalesMomentumInput): boolean {
  const substantive = Math.max(0, params.substantiveUserTurnCount);
  const depth = Math.max(0, params.concreteFitDepth ?? 0);
  const engaged = Boolean(params.discoveryEngaged);

  if (substantive < 3 && depth < 2 && !engaged) return false;

  const dims = countMomentumDimensions(params.allUserText);
  const minDims = substantive >= 5 || depth >= 3 ? 2 : 3;
  return dims >= minDims;
}

/** Loose promises that often hallucinate when not grounded in verified context. */
export function replyImpliesUngroundedCustomDeliverable(reply: string, verifiedContext: string): boolean {
  const r = String(reply || "");
  const ctx = String(verifiedContext || "").toLowerCase();

  if (
    !/\b(I'll create|I will create|custom demo|tailored demo|räätälö|raatalo|teen sulle|teen sinulle|luon sinulle|I('ll| will) (build|design|make)|esimerkkejä juuri sinulle|examples (tailored|just) for you)\b/i.test(
      r
    )
  ) {
    return false;
  }

  if (
    /\b(demo|toteutus|toteutan|suunnittel|design|custom|räätälö|prototype|prototyyp|esimerkkisivu|reference)\b/i.test(ctx)
  ) {
    return false;
  }

  return true;
}
