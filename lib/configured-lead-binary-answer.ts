/**
 * Normalizes user replies to configured *binary* lead questions (e.g. Onko…? Haluaisitko…?).
 * Used by /api/chat/public so elaborated Finnish/English yes/no still counts as an answer.
 */

function normalizeForBinaryMatch(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns trimmed original text when the message is a clear yes/no style answer; otherwise null.
 */
export function normalizeBinaryLeadAnswer(value: string): string | null {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (/\?/.test(raw)) return null;

  const n = normalizeForBinaryMatch(raw);

  if (
    /^(kyllä|kylla|joo|juu|jep|jees|ok|okei|yes|yep|yeah|yup|sure|absolutely|totta kai|tottakai|of course|oui|si|sí|sì|ja|jawohl|sim|oui merci|si gracias)$/iu.test(
      n
    )
  ) {
    return raw;
  }
  if (/^(nah|nope)$/i.test(n)) {
    return raw;
  }
  if (
    /^(ei|en|ei kiitos|en kiitos|no|nope|not now|maybe later|non|nein|nej|não|nao|non merci)$/iu.test(n)
  ) {
    return raw;
  }

  /* Elaborated but still binary-ish (e.g. "ei ole", "ei oo", "kyllä kiitos", "no i don't").
     Avoid \b after non-ASCII letters — JS \b is not Unicode-safe without /u on all engines. */
  const maxLen = 72;
  if (n.length > maxLen) return null;

  const yesPrefixes = [
    "kyllä ",
    "kylla ",
    "joo ",
    "juu ",
    "yes ",
    "yep ",
    "yeah ",
    "sure ",
    "oui ",
    "si ",
    "sí ",
    "sì ",
    "ja ",
    "sim ",
    "jawohl ",
  ];
  const noPrefixes = ["ei ", "en ", "no ", "nope ", "non ", "nein ", "nej ", "não ", "nao "];
  for (const p of yesPrefixes) {
    if (n.startsWith(p)) return raw;
  }
  for (const p of noPrefixes) {
    if (n.startsWith(p)) return raw;
  }

  return null;
}
