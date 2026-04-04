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

function normalizeReplyLang(replyLang: ReplyLang | string): ReplyLang {
  const lang = String(replyLang || "").toLowerCase();
  if (lang === "fi" || lang === "en" || lang === "fr" || lang === "sv" || lang === "de" || lang === "es" || lang === "pt") {
    return lang;
  }
  return "en";
}

const leadFlowText = {
  contactCaptureQuestion: {
    fi: "Selvä — laita sähköposti tai puhelinnumero, niin laitetaan tää eteenpäin?",
    en: "Got it — share your email or phone number so we can move this forward?",
    fr: "Parfait — peux-tu partager ton e-mail ou ton numéro de téléphone pour avancer ?",
    sv: "Toppen — kan du dela din e-post eller ditt telefonnummer så går vi vidare?",
    de: "Alles klar — kannst du deine E-Mail oder Telefonnummer teilen, damit wir weitermachen können?",
    es: "Perfecto — ¿puedes compartir tu correo o teléfono para que avancemos?",
    pt: "Perfeito — podes partilhar o teu e-mail ou número de telefone para avançarmos?",
  },
  leadSavedStatusLine: {
    fi: "Yhteystiedot tallennettu.",
    en: "Your contact details have been saved.",
    fr: "Vos coordonnées ont bien été enregistrées.",
    sv: "Dina kontaktuppgifter har sparats.",
    de: "Ihre Kontaktdaten wurden gespeichert.",
    es: "Tus datos de contacto se han guardado.",
    pt: "Os seus dados de contacto foram guardados.",
  },
  leadDuplicateStatusLine: {
    fi: "Tämä sähköposti on jo tallennettu.",
    en: "We already have this email on file.",
    fr: "Nous avons déjà cet e-mail enregistré.",
    sv: "Vi har redan den här e-postadressen sparad.",
    de: "Diese E-Mail-Adresse haben wir bereits gespeichert.",
    es: "Ya tenemos este correo guardado.",
    pt: "Já temos este e-mail guardado.",
  },
  manualEmailCompletion: {
    fi: "Mahtavaa — otamme sinuun pian yhteyttä!",
    en: "Great — we’ll be in touch soon!",
    fr: "Parfait — nous vous contacterons bientôt !",
    sv: "Perfekt — vi kontaktar dig snart!",
    de: "Perfekt — wir melden uns bald bei Ihnen!",
    es: "Perfecto — nos pondremos en contacto contigo pronto.",
    pt: "Perfeito — entraremos em contacto em breve.",
  },
} as const;

export function leadContactCaptureQuestion(replyLang: ReplyLang): string {
  const lang = normalizeReplyLang(replyLang);
  return leadFlowText.contactCaptureQuestion[lang];
}

/** Short line under the assistant bubble (embed / UI). */
export function leadSavedStatusLine(replyLang: ReplyLang): string {
  const lang = normalizeReplyLang(replyLang);
  return leadFlowText.leadSavedStatusLine[lang];
}

export function leadDuplicateStatusLine(replyLang: ReplyLang): string {
  const lang = normalizeReplyLang(replyLang);
  return leadFlowText.leadDuplicateStatusLine[lang];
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
  const lang = normalizeReplyLang(params.replyLang);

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
  return leadFlowText.manualEmailCompletion[lang];
}
