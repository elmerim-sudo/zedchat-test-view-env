/**
 * Post–lead capture: wrap-up tone, email correction, no re-pitch (prompt + small presets).
 * No schema changes.
 */

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s@._+-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const EMAIL_RE = /\b([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/;

export type LeadEmailCorrectionResult = {
  detected: boolean;
  email: string | null;
};

/**
 * User fixes email after lead saved — not a new sales thread.
 */
export function detectLeadEmailCorrection(
  text: string,
  leadCaptured: boolean
): LeadEmailCorrectionResult {
  if (!leadCaptured) return { detected: false, email: null };
  const raw = String(text || "").trim();
  if (raw.length < 5 || raw.length > 320) return { detected: false, email: null };

  const m = raw.match(EMAIL_RE);
  if (!m?.[1]) return { detected: false, email: null };
  const email = m[1].trim();

  const correctionCue =
    /\b(hups|oops|pahoittelut|sorry|korjaan|tarkoitin|väärä|väärin|wrong|oikea\s+on|siis|actually|i mean|meant|korjaus|correct\s+email|update\s+email|sähköposti\s+on)\b/i.test(
      raw
    );

  const withoutEmail = raw.replace(m[0], " ").trim();
  const wordCount = withoutEmail
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean).length;
  const mostlyEmail = wordCount <= 4;

  if (!correctionCue && !mostlyEmail) return { detected: false, email: null };

  return { detected: true, email };
}

export function isPostLeadPoliteDecline(text: string): boolean {
  const t = norm(text);
  if (t.length > 72) return false;
  if (/^(ei kiitos|ei kiitos\.|ei tarvii|ei tarvitse|ei muuta|ei tällä erää|siinä kaikki|ei oo muuta|ei ole muuta)\b/i.test(t))
    return true;
  if (/^(no thanks|i'?m good|all good|that'?s all|nothing else)\b/i.test(t)) return true;
  if (/^ei\s*$/i.test(String(text || "").trim())) return true;
  return false;
}

export type AckPromptContext = "strict_lead_opening" | "general" | "post_lead";

export function chooseShortAcknowledgmentHint(params: {
  replyLang: "fi" | "en";
  sessionSeed: string;
  context: AckPromptContext;
}): { hint: string; variantId: string } {
  const n = Math.abs(
    params.sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0) +
      (params.context === "strict_lead_opening" ? 3 : 0)
  );
  const fiGeneral = [
    {
      id: "fi_none",
      hint: "Ack: voit jättää aloitusfillerin pois jos viesti toimii suoraan.",
    },
    { id: "fi_selva", hint: "Yksi sana riittää: “Selvä.” — ei “Selvä, kiitos.”" },
    { id: "fi_ok", hint: "Kevyt: “Okei.” / “Hyvä.”" },
    { id: "fi_kuulostaa", hint: "“Kuulostaa selvältä.” — lyhyt." },
    { id: "fi_jep", hint: "Hyvin rento: “Jep.” vain jos konteksti sopii." },
  ];
  const enGeneral = [
    { id: "en_none", hint: "Skip filler ack if the line stands alone." },
    { id: "en_ok", hint: "Light: “Ok.” / “Got it.”" },
    { id: "en_good", hint: "“Good.” — one word." },
    { id: "en_makes", hint: "“Makes sense.” — short." },
  ];
  const fiStrict = [
    {
      id: "fi_strict_min",
      hint: "Älä aloita “Selvä, kiitos.” — mieluummin “Hyvä — ” tai suoraan kysymys.",
    },
    {
      id: "fi_strict_direct",
      hint: "Voit mennä suoraan configured kysymykseen ilman kiitos-filleriä.",
    },
    {
      id: "fi_strict_aloitetaan",
      hint: "Kevyt silta: “Hyvä, aloitetaan siitä.” + kysymys — max ~6 sanaa ennen kysymystä.",
    },
  ];
  const enStrict = [
    { id: "en_strict_min", hint: "Avoid “Thanks, got it.” — use “Good — ” or go straight to the question." },
    { id: "en_strict_direct", hint: "You may open directly with the configured question." },
  ];
  const fiPost = [
    {
      id: "fi_post_min",
      hint: "Post-lead: vältä “Selvä, kiitos” -avausta; vahvista lyhyesti tai vastaa asiaan.",
    },
  ];
  const enPost = [
    { id: "en_post_min", hint: "Post-lead: skip repetitive thanks-openers; confirm briefly or answer." },
  ];

  let pool: Array<{ id: string; hint: string }>;
  if (params.context === "strict_lead_opening") {
    pool = params.replyLang === "fi" ? fiStrict : enStrict;
  } else if (params.context === "post_lead") {
    pool = params.replyLang === "fi" ? fiPost : enPost;
  } else {
    pool = params.replyLang === "fi" ? fiGeneral : enGeneral;
  }
  const pick = pool[n % pool.length];
  return { hint: pick.hint, variantId: pick.id };
}

export function formatLeadEmailCorrectionReply(replyLang: "fi" | "en", email: string): string {
  if (replyLang === "fi") {
    return `Kiitos, päivitin sähköpostiksi ${email}.`;
  }
  return `Thanks — I’ve updated the email to ${email}.`;
}

export function formatLeadEmailCorrectionFailedReply(replyLang: "fi" | "en"): string {
  if (replyLang === "fi") {
    return "En saanut päivitettyä sähköpostia juuri nyt — kokeiletko lähettää osoitteen uudestaan?";
  }
  return "I couldn’t update the email just now — please try sending the address again.";
}

export function choosePostLeadPoliteClosingReply(
  replyLang: "fi" | "en",
  sessionSeed: string
): string {
  const n = Math.abs(sessionSeed.split("").reduce((a, c) => a + c.charCodeAt(0), 0) + 11);
  const fi = [
    "Selvä. Palaamme sinulle pian sähköpostitse.",
    "Selvä homma. Seuraavat tiedot tulevat sähköpostiin.",
    "Kaikki kunnossa. Palaamme sinulle sähköpostitse.",
  ];
  const en = [
    "Sounds good — we’ll follow up by email shortly.",
    "All set — you’ll hear from us by email.",
    "Got it — we’ll reach out by email.",
  ];
  const pool = replyLang === "fi" ? fi : en;
  return pool[n % pool.length];
}

/** True when user message looks like a new real topic (not decline/thanks-only). */
export function isPostLeadSubstantiveNewTopic(text: string): boolean {
  const raw = String(text || "").trim();
  if (raw.length < 12) return false;
  const t = norm(raw);
  if (isPostLeadPoliteDecline(raw)) return false;
  return (
    /\b(mikä|mitä|miten|paljonko|hinta|price|cost|voitteko|voisitteko|what|how|why|when|where|explain|kerro|lisää)\b/i.test(
      t
    ) || /\?\s*$/.test(raw)
  );
}
