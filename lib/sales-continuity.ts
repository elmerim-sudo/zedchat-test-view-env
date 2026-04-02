/**
 * Distinguish soft “not yet” CTA deferrals from hard rejection, and detect sales meta-feedback.
 * Keeps Straight Line momentum: deferral = reduce uncertainty, not passive exit.
 */

function norm(text: string): string {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clear lack of interest / end — not “not yet”. */
export function isHardInterestDecline(text: string): boolean {
  const t = norm(text);
  if (t.length < 2 || t.length > 160) return false;

  if (/\b(en vielä|ei vielä|not yet|not right now|later maybe)\b/i.test(t)) {
    return false;
  }

  return (
    /^ei kiinnosta\b/i.test(t) ||
    /^en kiinnosta\b/i.test(t) ||
    /\b(ei kiinnosta|en kiinnosta|ei huvita|not interested|no interest)\b/i.test(t) ||
    /^(ei tarvi|ei tarvitse|en tarvi|skip|pass)\b/i.test(t) ||
    /^no thanks\b/i.test(t) ||
    /^ei kiitos\b/i.test(t)
  );
}

/**
 * User defers the proposed next step / CTA without rejecting the conversation.
 * Must NOT be classified as lead_declined or vague-objection autopilot.
 */
export function isSoftCtaDeferral(text: string): boolean {
  const raw = String(text || "").trim();
  if (raw.length < 4 || raw.length > 140) return false;
  if (isHardInterestDecline(text)) return false;

  const t = norm(text);

  if (/^(mikä|mitä|millainen|kuinka|miten|miksi|milloin|missä|paljonko|who|what|how|why)\b/i.test(t)) {
    return false;
  }

  return (
    /\b(en vielä|ei vielä|vielä ei|ei ihan vielä|ei vielä ainakaan|ainakaan vielä)\b/i.test(t) ||
    /\b(en tiedä vielä|ei tiedä vielä|don'?t know yet)\b/i.test(t) ||
    /\b(ei tässä vaiheessa|not at this stage)\b/i.test(t) ||
    /\b(ehkä myöhemmin|myöhemmin ehkä|katotaan myöhemmin|katsotaan myöhemmin|we('ll)? see later|another time)\b/i.test(t) ||
    /\b(ei toistaiseksi|ei nyt vielä|ei nyt oikein)\b/i.test(t) ||
    /\b(not yet|maybe later|not right now|not now|later is ok)\b/i.test(t) ||
    /^ehkä\.?$/i.test(raw) ||
    /^maybe\.?$/i.test(raw) ||
    /^ei nyt\b/i.test(raw) ||
    /^not now\b/i.test(raw)
  );
}

/** User challenges pacing / “why aren’t you selling” — take control back, continue selling. */
export function isSalesMetaFeedback(text: string): boolean {
  const t = norm(text);
  if (t.length < 8 || t.length > 220) return false;

  if (/^(mikä|mitä|millainen)\s+(on|oli)\b/i.test(t) && !/\b(miksi|miks)\b/i.test(t)) {
    return false;
  }

  return (
    /\b(miksi et (myy|myydä|kysy|kysynyt|kysyisit|pyydä|pyytänyt|pyytäisi|etene|eten|edistä|kerro|tarjoa|jatka|jatko|tarruta|tee varaus|tehnyt varauksen|varaa|varauksen))\b/i.test(
      t
    ) ||
    /\b(miks et (myy|kysy|pyydä|etene|jatka|tee varaus))\b/i.test(t) ||
    /\bwhy (don'?t|won'?t|didn'?t) you (sell|ask|push|offer|continue|follow up)\b/i.test(t) ||
    /\bwhy (aren'?t|ain'?t) you (selling|asking|pushing)\b/i.test(t)
  );
}

/**
 * Heuristic: previous assistant turn proposed a concrete next step / soft close (not just Q&A).
 */
export function assistantRecentlyOfferedCtaOrNextStep(assistantText: string): boolean {
  const s = String(assistantText || "").trim();
  if (s.length < 14) return false;
  const t = s.toLowerCase();

  if (/\b(what services|mitä palvelu|mitä teette|kerro lisää|happy to explain)\b/i.test(t)) {
    if (
      !/\b(haluaisitko|haluatko|voisiko|varaa|tarkastus|kuntotarkast|inspection|booking|demo|sähköpost|email|jätä|ota yhteyttä|ilmainen|free|next step|tarjous|quote)\b/i.test(
        t
      )
    ) {
      return false;
    }
  }

  return (
    /\b(haluaisitko|haluatko|voisitko|voisiko|kiinnostaisiko|varaa|varata|tarkastus|kuntotarkast|katselm|inspection|survey|booking|book a|schedule|demo|sähköpost|sähköposti|email (me|your)|jätä email|leave your email|ota yhteyttä|get in touch|ilmainen|free (inspection|demo|consult)|next step|lähetä|send (you|us))\b/i.test(
      t
    )
  );
}

export function describeWhyContinueAfterDeferral(params: {
  salesMeta: boolean;
  softDeferral: boolean;
  assistantOffered: boolean;
}): { whyConversationContinues: string; whyNoPassiveExit: string } {
  if (params.salesMeta) {
    return {
      whyConversationContinues: "sales_meta_feedback_realign_control",
      whyNoPassiveExit: "meta_feedback_requires_forward_motion_not_cs_wrapup",
    };
  }
  if (params.softDeferral && params.assistantOffered) {
    return {
      whyConversationContinues: "soft_cta_deferral_is_uncertainty_not_exit",
      whyNoPassiveExit: "blocked_passive_here_if_you_need_me_style_endings",
    };
  }
  return {
    whyConversationContinues: "n_a",
    whyNoPassiveExit: "n_a",
  };
}
