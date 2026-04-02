/**
 * Classifies the *last assistant* message to interpret weak "yes/no" replies in context.
 * Not model-based — deterministic heuristics only.
 */

export type AssistantQuestionKind =
  | "info_followup"
  | "micro_commitment"
  | "demo_close"
  | "configured_lead"
  | "email_ask"
  | "other";

const norm = (s: string) =>
  String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * What kind of question / offer did the assistant most recently make?
 * Order matters: more specific patterns first.
 */
export function classifyPreviousAssistantQuestionType(
  assistantText: string
): AssistantQuestionKind {
  const t = norm(assistantText);
  if (t.length < 8) return "other";

  if (
    /\b(sähköpost|sähköposti|email|sähköpostiosoite|lähetä.* osoite)\b/i.test(t) ||
    /\b(what'?s your email|your email)\b/i.test(t)
  ) {
    return "email_ask";
  }

  if (
    /\b(ilmainen demo|free demo|nähdä.*demo|nähdä demon|haluatko.*demo|would you like.*demo|book(ing)? (a )?demo|varaa.*demo)\b/i.test(
      t
    )
  ) {
    return "demo_close";
  }

  // Clear next-step ask (any sector): inspection / booking / demo / email / quote — weak "ok/joo" may affirm this.
  const rawA = String(assistantText || "");
  if (
    /\?/.test(rawA) &&
    /\b(halua(isi)?t(ko)?|vois(itko|immeko|iko)|sopi(is|ko)|would you like|do you want|can we|should we|voinko|could we)\b/i.test(
      t
    ) &&
    /\b(tarkastus|kuntotarkast|inspection|survey|kartoitu|assessment|arvio|varaa|book(ing)?|schedule|aika|slot|demo|sähköpost|email|yhteydenot|contact|tarjous|quote|käynti|visit|maksuton|free|ilmainen)\b/i.test(
      t
    )
  ) {
    return "demo_close";
  }

  if (
    /\b(kuulostaako|kuulostaako tutulta|oikeasti hyötyä|hyödylliseltä|relevantilta|testaamaan|kiinnostaisiko\s+tuo|tuntuuko\s+tuo|does that sound|sound useful|make sense for you|sound relevant|worth (a )?quick|worth trying)\b/i.test(
      t
    )
  ) {
    return "micro_commitment";
  }

  if (
    /\b(lead_questions|configured question|verbatim_lead)\b/i.test(t) ||
    /\b(tässä seuraava kysymys|next question in sequence)\b/i.test(t)
  ) {
    return "configured_lead";
  }

  if (
    /\b(halua(isi)?t(ko)? tietää lisää|tietää lisää.*ominaisu|features or pricing|ominaisuuksista tai hinnoista|hinnoista tai ominaisuuksista|lisää.*hinnoista|lisää.*ominaisuuksista|would you like to know more|want to hear more|more about (the )?(features|pricing))\b/i.test(
      t
    ) ||
    /\b(kerroko lisää|tell me more)\b/i.test(t)
  ) {
    return "info_followup";
  }

  return "other";
}

/**
 * Weak "kyllä/joo/yes" — should it count as *lead / demo* interest (unlock / advance close)?
 * "Yes" to an informational follow-up only continues the info path.
 */
export function weakAffirmativeCountsAsLeadInterest(kind: AssistantQuestionKind): boolean {
  switch (kind) {
    case "info_followup":
      return false;
    case "micro_commitment":
    case "demo_close":
    case "email_ask":
    case "configured_lead":
      return true;
    default:
      return false;
  }
}

export type InterpretedYesNo = {
  raw: "yes" | "no" | "neither";
  interpretedAs:
    | "continue_informational_path"
    | "affirm_micro_commitment"
    | "affirm_demo_or_close_step"
    | "affirm_generic"
    | "decline_or_unclear";
};

/**
 * For dev logs and fine-tuning — how to read a minimal reply given the last assistant turn.
 */
export function interpretMeaningOfYesNoReply(params: {
  lastUserText: string;
  previousAssistantKind: AssistantQuestionKind;
  isWeakAffirmativeOnly: boolean;
}): InterpretedYesNo {
  const rawTrim = String(params.lastUserText || "").trim();
  const t = norm(rawTrim);
  const weak = params.isWeakAffirmativeOnly;

  let raw: InterpretedYesNo["raw"] = "neither";
  if (/^(kyllä|joo|juu|jep|yes|sure|yep|ok|okei)\b/i.test(t)) raw = "yes";
  else if (/^(ei|ei kiitos|no|nope)\b/i.test(t) && t.length < 32) raw = "no";

  if (weak && raw === "yes") {
    if (params.previousAssistantKind === "info_followup") {
      return {
        raw: "yes",
        interpretedAs: "continue_informational_path",
      };
    }
    if (params.previousAssistantKind === "micro_commitment") {
      return { raw: "yes", interpretedAs: "affirm_micro_commitment" };
    }
    if (
      params.previousAssistantKind === "demo_close" ||
      params.previousAssistantKind === "email_ask"
    ) {
      return { raw: "yes", interpretedAs: "affirm_demo_or_close_step" };
    }
    return { raw: "yes", interpretedAs: "affirm_generic" };
  }

  if (raw === "no") {
    return { raw: "no", interpretedAs: "decline_or_unclear" };
  }

  return { raw, interpretedAs: "decline_or_unclear" };
}
