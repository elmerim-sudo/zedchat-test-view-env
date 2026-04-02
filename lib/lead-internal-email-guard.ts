import type { LoadedChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Internal delivery addresses that must never appear in customer-facing chat. */
export function collectInternalLeadEmails(config: LoadedChatbotSalesConfig): string[] {
  const e = config.leadDestinationEmail?.trim();
  return e ? [e] : [];
}

export function filterPublicContactInfo(
  info: { email?: string; phone?: string; url?: string },
  internalEmails: string[]
): { email?: string; phone?: string; url?: string } {
  const set = new Set(internalEmails.map((x) => x.trim().toLowerCase()).filter(Boolean));
  const email = info.email?.trim();
  if (email && set.has(email.toLowerCase())) {
    return { ...info, email: undefined };
  }
  return { ...info };
}

/** Redact internal addresses from RAG / context before they reach the model prompt. */
export function redactInternalEmailsFromText(text: string, internalEmails: string[]): string {
  let out = String(text || "");
  for (const raw of internalEmails) {
    const e = String(raw).trim();
    if (!e) continue;
    const re = new RegExp(escapeRegex(e), "gi");
    out = out.replace(re, "[redacted-internal]");
  }
  return out;
}

export function replyContainsForbiddenInternalEmail(reply: string, internalEmails: string[]): boolean {
  const lower = String(reply || "").toLowerCase();
  for (const raw of internalEmails) {
    const n = String(raw).trim().toLowerCase();
    if (n && lower.includes(n)) return true;
  }
  return false;
}
