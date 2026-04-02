import type { ReplyLang } from "@/lib/reply-language";

export type LeadFollowupMethod = "manual_email" | "booking_link" | "sales_team_contact";

export function normalizeLeadFollowupMethod(raw: unknown): LeadFollowupMethod {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (s === "booking_link" || s === "sales_team_contact") return s;
  return "manual_email";
}

function trimCopy(value: string): string {
  const s = String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
  return s.slice(0, 400);
}

/** Short line under the assistant bubble (embed / UI). */
export function leadSavedStatusLine(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "Yhteystiedot tallennettu."
    : "Your contact details have been saved.";
}

export function leadDuplicateStatusLine(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "Tämä sähköposti on jo tallennettu."
    : "We already have this email on file.";
}

/** Assistant message when the same email was sent again in-chat. */
export function leadDuplicateAssistantReply(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "Kiitos — olemme jo vastaanottaneet tämän sähköpostiosoitteen."
    : "Thanks — we already have that email from you.";
}

export function leadDeliveryWarningMessage(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "Liidi tallennettiin, mutta sähköpostin lähetys epäonnistui."
    : "Lead saved, but email delivery failed.";
}

/** When a reply accidentally includes an internal delivery address — safe replacement. */
export function leadSafeCaptureReply(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "Voin auttaa tässä — jätä sähköpostisi, niin lähetämme seuraavat tiedot sinulle."
    : "I can help with that — leave your email and we’ll send you the next details.";
}

/** When persistChatLead returned ok:false — never imply the lead was stored. */
export function leadPersistFailedAssistantReply(replyLang: ReplyLang): string {
  return replyLang === "fi"
    ? "En saanut tallennettua sähköpostiasi juuri nyt — lähetätkö sen uudestaan? Jatketaan muuten keskustelulla."
    : "I couldn’t save your email just now — could you send it again? We can keep chatting either way.";
}

/**
 * Short, natural closing line after a lead is captured (no fake booking promises).
 * All branches use the same replyLang (no per-phrase language mixing).
 */
export function buildLeadCompletionReply(params: {
  replyLang: ReplyLang;
  leadFollowupMethod: LeadFollowupMethod;
  leadFollowupCopy?: string | null;
  /** Grounded line from VERIFIED_CONTEXT / KB about next step (optional). */
  kbGroundedNextStep?: string | null;
  hasBookingCta?: boolean;
  ctaUrl?: string | null;
}): string {
  const custom = trimCopy(params.leadFollowupCopy || "");
  if (custom) return custom;

  const kb = trimCopy(params.kbGroundedNextStep || "");
  const lang = params.replyLang;

  if (kb && !params.leadFollowupCopy) {
    if (lang === "fi") {
      return `Kiitos. ${kb}`.replace(/\s+/g, " ").trim();
    }
    return `Thanks. ${kb}`.replace(/\s+/g, " ").trim();
  }

  const method = params.leadFollowupMethod || "manual_email";

  if (method === "booking_link" && params.hasBookingCta && params.ctaUrl) {
    if (lang === "fi") {
      return "Kiitos — voit jatkaa varaamalla ajan tai avaamalla alla olevan linkin.";
    }
    return "Thanks — you can continue with the booking link below.";
  }

  if (method === "booking_link") {
    if (lang === "fi") {
      return "Kiitos — voit jatkaa seuraavasta askeleesta varauslinkin kautta, kun se on käytössä.";
    }
    return "Thanks — the next step is to use the booking link when it is available.";
  }

  if (method === "sales_team_contact") {
    if (lang === "fi") {
      return "Kiitos — tiimi palaa sinulle pian.";
    }
    return "Thanks — our team will get back to you soon.";
  }

  // manual_email (default)
  if (lang === "fi") {
    return "Kiitos — lähetämme seuraavat tiedot sähköpostiin.";
  }
  return "Thanks — we’ll follow up with the next details by email.";
}
