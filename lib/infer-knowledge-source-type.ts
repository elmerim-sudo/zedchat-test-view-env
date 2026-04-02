export type KnowledgeSourceType =
  | "faq"
  | "company_info"
  | "pricing"
  | "products"
  | "booking"
  | "policies"
  | "trusted_document"
  | "general";

function normalize(text: string) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s,._-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeCsv(content: string) {
  const firstLine = String(content || "").split("\n")[0] || "";
  return firstLine.includes(",") && firstLine.split(",").length >= 2;
}

function csvHeaders(content: string): string[] {
  const firstLine = String(content || "").split("\n")[0] || "";
  return firstLine
    .split(",")
    .map((item) => normalize(item))
    .filter(Boolean);
}

export function inferKnowledgeSourceType(input: {
  name?: string | null;
  content?: string | null;
  declaredType?: string | null;
}): KnowledgeSourceType {
  const declared = normalize(String(input.declaredType || ""));
  const name = normalize(String(input.name || ""));
  const content = String(input.content || "");
  const normalizedContent = normalize(content).slice(0, 6000);

  if (declared === "products" || declared === "product") return "products";
  if (declared === "booking" || declared === "bookings") return "booking";
  if (declared === "pricing" || declared === "price") return "pricing";
  if (declared === "faq") return "faq";
  if (declared === "policies" || declared === "policy") return "policies";
  if (declared === "company_info" || declared === "company") return "company_info";
  if (declared === "pdf" || declared === "trusted_document") return "trusted_document";

  if (/\b(products?|catalog|tuotteet|products\.csv)\b/.test(name)) return "products";
  if (/\b(booking|bookings|appointments?|vara(us|ukset)|booking\.csv)\b/.test(name)) return "booking";
  if (/\b(pricing|prices?|hinta|hinnasto|price list)\b/.test(name)) return "pricing";
  if (/\b(faq|questions?|ukk|q&a)\b/.test(name)) return "faq";
  if (/\b(policy|policies|privacy|terms|refund|return|gdpr|toimitusehdot)\b/.test(name))
    return "policies";
  if (/\b(pdf|brochure|manual|guide|datasheet|price list|catalogue|catalog)\b/.test(name))
    return "trusted_document";
  if (/\b(company|about|yritys|meistä|about us|team)\b/.test(name)) return "company_info";

  if (looksLikeCsv(content)) {
    const headers = csvHeaders(content).join(" ");
    if (/\b(name)\b/.test(headers) && /\b(price|amount|cost)\b/.test(headers)) return "products";
    if (/\b(service|booking|appointment|time|slot)\b/.test(headers)) return "booking";
    if (/\b(plan|tier|price|monthly|yearly)\b/.test(headers)) return "pricing";
  }

  if (/\b(q:|question|kysymys)\b/.test(normalizedContent) && /\b(a:|answer|vastaus)\b/.test(normalizedContent)) {
    return "faq";
  }
  if (/\b(pricing|price|hinta|eur|€|monthly|yearly|plan)\b/.test(normalizedContent))
    return "pricing";
  if (/\b(privacy|terms|refund|return policy|cookie|gdpr)\b/.test(normalizedContent))
    return "policies";
  if (/\b(about us|company|our mission|founded|tiimi|yritys)\b/.test(normalizedContent))
    return "company_info";

  return "general";
}
