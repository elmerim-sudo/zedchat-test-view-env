/**
 * Single source of truth for which human-visible language the assistant should use
 * for system strings, lead completion, and fallbacks in a chat turn.
 */
export type ReplyLang = "fi" | "en" | "fr" | "sv" | "de" | "es" | "pt";

const FI_HINT =
  /\b(moi|hei|terve|kiitos|mikä|mitä|mita|mika|paljonko|hinta|maksaa|kyllä|kylla|joo|juu|voitko|voisitko|tarvitsen|haluan|olen|tämä|tama|myös|myos|vai|onko|hyvä|hyva|auttaa|voisin|haluaisin|tarvitsisin|palvelu|tilaus|tilata)\b/i;

const EN_HINT =
  /\b(hi|hello|hey|thanks|thank you|please|what|how|when|where|price|pricing|can you|could you|would you|want|need|would|about|your|hello|support|help|buy|order|book)\b/i;

function stripEmails(text: string): string {
  return String(text || "").replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, " ");
}

function scoreSnippet(text: string): { fi: number; en: number } {
  const raw = stripEmails(text);
  let fi = 0;
  let en = 0;
  if (/[äöåÄÖÅ]/.test(raw)) fi += 5;
  if (FI_HINT.test(raw)) fi += 3;
  if (EN_HINT.test(raw)) en += 3;
  return { fi, en };
}

function parseAcceptLanguage(header: string | null | undefined): ReplyLang | null {
  if (!header) return null;
  const part = header.split(",")[0]?.trim().toLowerCase() ?? "";
  if (part.startsWith("fi")) return "fi";
  if (part.startsWith("en")) return "en";
  if (part.startsWith("fr")) return "fr";
  if (part.startsWith("sv")) return "sv";
  if (part.startsWith("de")) return "de";
  if (part.startsWith("es")) return "es";
  if (part.startsWith("pt")) return "pt";
  return null;
}

const WIDGET_LANG_SET = new Set<ReplyLang>(["fi", "en", "fr", "sv", "de", "es", "pt"]);

function coerceWidgetLangHint(raw: string | null | undefined): ReplyLang | null {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 12);
  if (!s) return null;
  return WIDGET_LANG_SET.has(s as ReplyLang) ? (s as ReplyLang) : null;
}

/**
 * Infer reply language from the latest user text and recent user messages (same thread).
 * Use for all backend-visible strings in /api/chat/public and related flows.
 *
 * When `widgetLangHint` is set (from embed `data-lang`), it wins so outcome copy matches
 * the configured widget language instead of guessing from the visitor's typing.
 */
export function resolveReplyLanguage(params: {
  lastUserText: string;
  recentUserMessages: string[];
  acceptLanguageHeader?: string | null;
  /** Explicit locale from widget embed (e.g. data-lang) — strongest signal */
  widgetLangHint?: string | null;
}): ReplyLang {
  const fromWidget = coerceWidgetLangHint(params.widgetLangHint);
  if (fromWidget) return fromWidget;

  const last = String(params.lastUserText || "");
  const recent = Array.isArray(params.recentUserMessages) ? params.recentUserMessages : [];

  let fi = 0;
  let en = 0;

  for (const line of recent) {
    const s = scoreSnippet(line);
    fi += s.fi;
    en += s.en;
  }

  const lastScore = scoreSnippet(last);
  fi += lastScore.fi * 2;
  en += lastScore.en * 2;

  if (fi > en) return "fi";
  if (en > fi) return "en";

  if (/[äöåÄÖÅ]/.test(stripEmails(last))) return "fi";

  const fromAccept = parseAcceptLanguage(params.acceptLanguageHeader);
  if (fromAccept) return fromAccept;

  return "en";
}

/**
 * When no conversation context exists (e.g. POST /api/chat/lead with only email),
 * use note text, optional explicit client hint, and Accept-Language.
 */
export function resolveReplyLanguageFromSnippet(params: {
  text: string;
  explicitReplyLang?: string | null;
  acceptLanguageHeader?: string | null;
}): ReplyLang {
  const raw = String(params.explicitReplyLang || "")
    .trim()
    .toLowerCase();
  if (raw === "fi" || raw === "en" || raw === "fr" || raw === "sv" || raw === "de" || raw === "es" || raw === "pt") return raw;

  const t = stripEmails(params.text || "");
  const s = scoreSnippet(t);
  if (s.fi > s.en) return "fi";
  if (s.en > s.fi) return "en";

  const fromAccept = parseAcceptLanguage(params.acceptLanguageHeader);
  if (fromAccept) return fromAccept;

  return "en";
}
