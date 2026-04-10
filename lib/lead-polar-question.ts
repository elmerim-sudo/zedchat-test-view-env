/**
 * Detects yes/no style *configured* lead questions so answers validate as binary,
 * not free_text (language-agnostic progression in /api/chat/public).
 */

function normLabel(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Dashboard / admin-configured question label → treat replies with normalizeBinaryLeadAnswer as binary. */
export function leadQuestionLabelIsPolarBinary(label: string): boolean {
  const n = normLabel(label);
  if (
    /^(kiinnostaisiko|kiinnostaako|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|onko|voisitko|sopisiko|kävisikö|kayvisiko|would you like|are you interested|do you want|do you have|have you got|have you|does that sound|shall we|want to|book|quote|inspection|demo)\b/i.test(
      n
    )
  ) {
    return true;
  }
  if (
    /^(avez vous|as tu|as-tu|voulez vous|voulez-vous|souhaitez vous|souhaitez-vous)\b/u.test(n)
  ) {
    return true;
  }
  if (/^(haben sie|hast du|möchten sie|möchtest du|mochten sie|mochtest du)\b/u.test(n)) {
    return true;
  }
  if (/^(tiene usted|tienes|quieres|quisieras|te gustaría|te gustaria)\b/u.test(n)) {
    return true;
  }
  if (/^(você tem|voce tem|você gostaria|voce gostaria|quer|gostaria)\b/u.test(n)) {
    return true;
  }
  if (/^(har du|har ni|vil du|vill du|skulle du|skulle ni)\b/u.test(n)) {
    return true;
  }
  return false;
}

/** Assistant paraphrase still counts as the polar step (alignment / answer typing). */
export function assistantTextLooksPolarLeadQuestion(text: string): boolean {
  if (!/[?？]/.test(String(text || ""))) return false;
  const n = normLabel(text);
  return /\b(kiinnostaisiko|kinnostaisiko|kiinostaako|haluaisitko|haluatko|olisiko|onko|voisitko|sopisiko|kävisikö|kayvisiko|would you|do you want|do you have|have you got|have you|are you interested|does that sound|want to|book|varata|tarkastus|inspection|demo|quote|arvio|avez vous|as tu|voulez vous|haben sie|hast du|möchten|tienes|quieres|você tem|gostaria|har du|vil du|skulle du)\b/i.test(
    n
  );
}
