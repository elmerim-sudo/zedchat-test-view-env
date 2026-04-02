/**
 * Lead notification recipient: chatbot Outcome sales profile first, then account owner.
 * (Sender SMTP credentials stay separate — see send-lead-email.)
 */

export type LeadRecipientResolutionSource = "chatbot_sales_profile" | "account_owner_fallback";

export function isValidEmailAddress(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

export function resolveLeadRecipientEmail(params: {
  /** From sales_profile_json leadDestinationEmail / lead_destination_email */
  leadDestinationFromSalesProfile?: string | null;
  /** chatBotMetadata.user_email — fallback when no valid lead destination */
  accountOwnerEmail: string;
}): {
  recipient: string;
  source: LeadRecipientResolutionSource;
  /** Normalized email used when source is chatbot_sales_profile; otherwise null */
  salesProfileLeadDestination: string | null;
  fallbackRecipient: string;
  /** Raw string from sales profile (for dev logs; may be invalid or empty) */
  rawSalesProfileValue: string | null;
} {
  const salesRaw = String(params.leadDestinationFromSalesProfile || "").trim();
  const fallback = String(params.accountOwnerEmail || "").trim().toLowerCase();

  if (salesRaw && isValidEmailAddress(salesRaw)) {
    return {
      recipient: salesRaw.toLowerCase(),
      source: "chatbot_sales_profile",
      salesProfileLeadDestination: salesRaw.toLowerCase(),
      fallbackRecipient: fallback,
      rawSalesProfileValue: salesRaw,
    };
  }

  return {
    recipient: fallback,
    source: "account_owner_fallback",
    salesProfileLeadDestination: null,
    fallbackRecipient: fallback,
    rawSalesProfileValue: salesRaw || null,
  };
}
