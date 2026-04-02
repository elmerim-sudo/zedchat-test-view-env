import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { inferKnowledgeSourceType } from "@/lib/infer-knowledge-source-type";
import { resolveWidgetCtaUrl } from "@/lib/widget-cta-url";
import type { LoadedChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import type { LeadFollowupMethod } from "@/lib/lead-completion-reply";
import { parseSimpleCsv } from "@/lib/parse-simple-csv";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

type SourceLite = {
  id: string;
  name: string;
  source_url: string | null;
  content: string | null;
  /** DB `knowledge_source.type` when available (widget preloaded / fallback). */
  declared_type?: string | null;
};

export type OutcomeContext =
  | {
      mode: "lead";
      leadMagnet?: string;
      /** True when an internal lead delivery inbox is configured (never expose the address in chat). */
      internalLeadDeliveryConfigured: boolean;
      leadFollowupMethod: LeadFollowupMethod;
      leadFollowupCopy?: string;
      callToActionLabel?: string;
      callToActionUrl?: string;
      summaryText: string;
    }
  | {
      mode: "product";
      callToActionLabel?: string;
      callToActionUrl?: string;
      summaryText: string;
      /** Trimmed knowledge-source URL when CSV rows omit links (CTA fallback). */
      catalogFallbackUrl?: string;
      products: Array<{
        id?: string;
        name: string;
        price?: string;
        url?: string;
        description?: string;
      }>;
    }
  | {
      mode: "booking";
      callToActionLabel?: string;
      callToActionUrl?: string;
      summaryText: string;
      catalogFallbackUrl?: string;
      bookings: Array<{
        id?: string;
        name: string;
        url?: string;
        description?: string;
      }>;
    }
  | {
      mode: "none";
      summaryText: string;
    };

const PRODUCT_SOURCE_NAMES = new Set([
  "products",
  "products.csv",
  "tuotteet",
  "catalog",
]);

const BOOKING_SOURCE_NAMES = new Set([
  "booking",
  "booking.csv",
  "varaus",
  "varaukset",
]);

function normalizeName(name: string | null | undefined): string {
  return String(name || "").trim().toLowerCase();
}

function isTargetSourceName(name: string | null | undefined, mode: "product" | "booking") {
  const normalized = normalizeName(name);
  return mode === "product"
    ? PRODUCT_SOURCE_NAMES.has(normalized)
    : BOOKING_SOURCE_NAMES.has(normalized);
}

function resolvePreloadedOutcomeSource(
  preloaded: SourceLite[],
  mode: "product" | "booking"
): SourceLite | undefined {
  const byName = preloaded.find((item) => isTargetSourceName(item.name, mode));
  if (byName) return byName;
  const want: "products" | "booking" = mode === "product" ? "products" : "booking";
  return preloaded.find(
    (item) =>
      inferKnowledgeSourceType({
        name: item.name,
        content: item.content,
        declaredType: item.declared_type ?? null,
      }) === want
  );
}

function firstValue(row: Record<string, string>, candidates: string[]): string | undefined {
  for (const key of candidates) {
    const value = String(row[key] || "").trim();
    if (value.length > 0) return value;
  }
  return undefined;
}

/** First non-empty line of content (trimmed). */
function firstNonEmptyLine(content: string): string {
  const lines = String(content || "").split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (t.length > 0) return t;
  }
  return "";
}

/**
 * Reject markdown / narrative blobs that `parseSimpleCsv` would mis-parse as "wide CSV"
 * (runtime evidence: header keys like `1. **acne spot care serum**: ...`).
 */
function isPlausibleProductCsvHeaderLine(firstLine: string): boolean {
  const t = firstLine.trim();
  if (t.length < 3 || t.length > 900) return false;
  if (/\*\*|^\s*#{1,3}\s/u.test(t)) return false;
  if (/^\s*\d+\.\s*\*\*/.test(t)) return false;

  const commas = (t.match(/,/g) || []).length;
  const semis = (t.match(/;/g) || []).length;
  const tabs = (t.match(/\t/g) || []).length;
  if (commas < 1 && semis < 1 && tabs < 1) return false;

  let parts: string[];
  if (tabs >= commas && tabs >= semis) {
    parts = t.split(/\t/).map((s) => s.trim()).filter(Boolean);
  } else if (semis > commas) {
    parts = t.split(";").map((s) => s.trim()).filter(Boolean);
  } else {
    parts = t.split(",").map((s) => s.trim()).filter(Boolean);
  }
  if (parts.length < 2) return false;

  const slug =
    /^(name|nimi|tuote|title|product|url|link|osoite|linkki|hinta|price|sku|id|kuvaus|desc)\w*$/i;
  const anySlug = parts.some((p) => {
    const head = p.split(/\s+/)[0] || "";
    return slug.test(p) || slug.test(head);
  });
  const avg = parts.reduce((a, p) => a + p.length, 0) / parts.length;
  if (anySlug) return avg <= 120;
  return avg <= 52 && parts.every((p) => p.length < 110);
}

function stripTrailingUrlPunct(url: string): string {
  return String(url || "").replace(/[),.;]+$/g, "").trim();
}

function guessTitleFromProse(text: string, fallback: string): string {
  const bold = String(text || "").match(/\*\*\s*([^*]{1,120})\s*\*\*/);
  if (bold?.[1]) return bold[1].replace(/\s+/g, " ").trim();
  const line = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 2 && l.length < 200);
  if (line) return line.replace(/^[\d.]+\s*/, "").slice(0, 120).trim();
  return fallback;
}

function guessProductNameFromProse(text: string): string {
  return guessTitleFromProse(text, "Tuote");
}

type ProductRow = NonNullable<ReturnType<typeof mapProductRows>[number]>;

/** When the "products" source is prose, FAQs, or markdown with embedded shop links — still feed outcome + CTA. */
function syntheticProductsFromUnstructuredProductSource(source: SourceLite): ProductRow[] {
  const text = String(source.content || "");
  const sourceUrlFallback = String(source.source_url ?? "").trim() || undefined;
  const found = new Set<string>();

  const httpsRe = /https?:\/\/[^\s)"'<>[\]]+/gi;
  let m: RegExpExecArray | null;
  while ((m = httpsRe.exec(text)) !== null) {
    const u = stripTrailingUrlPunct(m[0] || "");
    if (u.length > 10) found.add(u);
  }

  const wwwRe = /\bwww\.[^\s)"'<>[\]]+/gi;
  while ((m = wwwRe.exec(text)) !== null) {
    const u = stripTrailingUrlPunct(`https://${m[0] || ""}`);
    if (u.length > 12) found.add(u);
  }

  const urls = [...found];
  const baseName = guessProductNameFromProse(text);

  if (urls.length === 0 && sourceUrlFallback) {
    return [
      {
        id: `${source.id}:prose:0`,
        name: baseName,
        price: undefined,
        url: sourceUrlFallback,
        description: undefined,
      },
    ];
  }

  return urls.slice(0, 40).map((url, index) => ({
    id: `${source.id}:prose:${index}`,
    name: urls.length === 1 ? baseName : `${baseName} (${index + 1})`,
    price: undefined,
    url,
    description: undefined,
  }));
}

function loadProductRowsFromSource(source: SourceLite): {
  products: ProductRow[];
  csvRows: ReturnType<typeof parseSimpleCsv>;
  usedProseFallback: boolean;
} {
  const raw = String(source.content || "");
  const head = firstNonEmptyLine(raw);
  if (!isPlausibleProductCsvHeaderLine(head)) {
    return {
      products: syntheticProductsFromUnstructuredProductSource(source),
      csvRows: [],
      usedProseFallback: true,
    };
  }
  const csvRows = parseSimpleCsv(raw);
  let products = mapProductRows(source, csvRows);
  if (products.length === 0 && csvRows.length > 0) {
    const prose = syntheticProductsFromUnstructuredProductSource(source);
    if (prose.length > 0) {
      return { products: prose, csvRows, usedProseFallback: true };
    }
  }
  return { products, csvRows, usedProseFallback: false };
}

function mapProductRows(source: SourceLite, rows: ReturnType<typeof parseSimpleCsv>) {
  const sourceUrlFallback = String(source.source_url ?? "").trim() || undefined;
  return rows
    .map((row, index) => {
      const name = firstValue(row, [
        "name",
        "product",
        "title",
        "nimi",
        "tuote",
        "tuotenimi",
        "product_name",
        "product name",
        "tuotteen nimi",
        "artikel",
        "produkt",
      ]);
      if (!name) return null;
      const rowUrl = firstValue(row, [
        "url",
        "link",
        "product_url",
        "website",
        "product url",
        "product link",
        "shop_url",
        "shop url",
        "href",
        "buy_url",
        "buy link",
        "osoite",
        "linkki",
        "tuote_url",
        "tuotteen url",
      ]);
      return {
        id: `${source.id}:${index}`,
        name,
        price: firstValue(row, [
          "price",
          "amount",
          "cost",
          "hinta",
          "eur",
          "preis",
        ]),
        url: rowUrl || sourceUrlFallback,
        description: firstValue(row, [
          "description",
          "desc",
          "summary",
          "kuvaus",
          "beschreibung",
        ]),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
}

function parseBookingsFromSource(source: SourceLite) {
  const rows = parseSimpleCsv(String(source.content || ""));
  const sourceUrlFallback = String(source.source_url ?? "").trim() || undefined;
  return rows
    .map((row, index) => {
      const name = firstValue(row, [
        "name",
        "service",
        "title",
        "palvelu",
        "nimi",
        "palvelun nimi",
      ]);
      if (!name) return null;
      const rowUrl = firstValue(row, [
        "url",
        "link",
        "booking_url",
        "booking url",
        "booking link",
        "calendar_url",
        "calendar url",
        "osoite",
        "linkki",
        "varaus_url",
        "varauslinkki",
      ]);
      return {
        id: `${source.id}:${index}`,
        name,
        url: rowUrl || sourceUrlFallback,
        description: firstValue(row, [
          "description",
          "desc",
          "summary",
          "kuvaus",
        ]),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
}

function buildLeadSummary(config: LoadedChatbotSalesConfig): string {
  const parts = [
    config.mainOutcome ? `Main outcome: ${config.mainOutcome}.` : "",
    config.leadMagnet ? `Lead magnet: ${config.leadMagnet}.` : "",
    config.targetAudience ? `Target audience: ${config.targetAudience}.` : "",
  ].filter(Boolean);
  return parts.join(" ").trim() || "Guide conversation naturally toward qualified contact interest.";
}

function rowToSourceLite(row: {
  id: string;
  name: string;
  source_url: string | null;
  content: string | null;
  type: string;
}): SourceLite {
  return {
    id: row.id,
    name: row.name,
    source_url: row.source_url,
    content: row.content,
    declared_type: row.type,
  };
}

function buildKnowledgeSourceScope(
  organizationId: string,
  ownerUserEmail?: string | null
) {
  const byOrg = eq(knowledge_source.organization_id, organizationId);
  const email = String(ownerUserEmail || "").trim();
  if (!email) return byOrg;
  return or(
    byOrg,
    and(isNull(knowledge_source.organization_id), eq(knowledge_source.user_email, email))
  );
}

async function fallbackFetchOutcomeSource(params: {
  organizationId?: string | null;
  mode: "product" | "booking";
  ownerUserEmail?: string | null;
}): Promise<SourceLite | null> {
  if (!params.organizationId) return null;

  const scope = buildKnowledgeSourceScope(
    params.organizationId,
    params.ownerUserEmail
  );

  const [byName] = await db
    .select({
      id: knowledge_source.id,
      name: knowledge_source.name,
      source_url: knowledge_source.source_url,
      content: knowledge_source.content,
      type: knowledge_source.type,
    })
    .from(knowledge_source)
    .where(
      and(
        scope,
        params.mode === "product"
          ? or(
              eq(sql`lower(${knowledge_source.name})`, "products"),
              eq(sql`lower(${knowledge_source.name})`, "products.csv"),
              eq(sql`lower(${knowledge_source.name})`, "tuotteet"),
              eq(sql`lower(${knowledge_source.name})`, "catalog")
            )
          : or(
              eq(sql`lower(${knowledge_source.name})`, "booking"),
              eq(sql`lower(${knowledge_source.name})`, "booking.csv"),
              eq(sql`lower(${knowledge_source.name})`, "varaus"),
              eq(sql`lower(${knowledge_source.name})`, "varaukset")
            )
      )
    )
    .limit(1);

  if (byName) return rowToSourceLite(byName);

  const typeOrs =
    params.mode === "product"
      ? or(
          eq(sql`lower(${knowledge_source.type})`, "products"),
          eq(sql`lower(${knowledge_source.type})`, "product")
        )
      : or(
          eq(sql`lower(${knowledge_source.type})`, "booking"),
          eq(sql`lower(${knowledge_source.type})`, "bookings")
        );

  const [byType] = await db
    .select({
      id: knowledge_source.id,
      name: knowledge_source.name,
      source_url: knowledge_source.source_url,
      content: knowledge_source.content,
      type: knowledge_source.type,
    })
    .from(knowledge_source)
    .where(and(scope, typeOrs))
    .limit(1);

  if (byType) return rowToSourceLite(byType);

  const want: "products" | "booking" =
    params.mode === "product" ? "products" : "booking";
  const candidates = await db
    .select({
      id: knowledge_source.id,
      name: knowledge_source.name,
      source_url: knowledge_source.source_url,
      content: knowledge_source.content,
      type: knowledge_source.type,
    })
    .from(knowledge_source)
    .where(scope)
    .orderBy(desc(knowledge_source.last_updated))
    .limit(30);

  for (const row of candidates) {
    if (
      inferKnowledgeSourceType({
        name: row.name,
        content: row.content,
        declaredType: row.type,
      }) === want
    ) {
      return rowToSourceLite(row);
    }
  }

  return null;
}

export async function loadChatbotOutcomeContext(params: {
  salesConfig: LoadedChatbotSalesConfig;
  knowledgeSourceIds?: string[];
  organizationId?: string | null;
  /** Chatbot owner email: include legacy rows with `organization_id` null but same `user_email`. */
  outcomeSourceOwnerEmail?: string | null;
  preloadedSources?: SourceLite[];
  /** When sales profile omits CTA URL, use org website from `metadata` (onboarding). */
  fallbackCtaUrl?: string | null;
}): Promise<OutcomeContext> {
  const { salesConfig } = params;
  if (!salesConfig.enabled || salesConfig.mode === "none") {
    return {
      mode: "none",
      summaryText: "Outcome mode disabled. Keep normal helpful conversation.",
    };
  }

  if (salesConfig.mode === "lead") {
    return {
      mode: "lead",
      leadMagnet: salesConfig.leadMagnet,
      internalLeadDeliveryConfigured: Boolean(
        String(salesConfig.leadDestinationEmail || "").trim()
      ),
      leadFollowupMethod: salesConfig.leadFollowupMethod,
      leadFollowupCopy: salesConfig.leadFollowupCopy,
      callToActionLabel: salesConfig.callToActionLabel,
      callToActionUrl: salesConfig.callToActionUrl,
      summaryText: buildLeadSummary(salesConfig),
    };
  }

  const preloaded = Array.isArray(params.preloadedSources) ? params.preloadedSources : [];
  const outcomeMode: "product" | "booking" =
    salesConfig.mode === "product" ? "product" : "booking";
  let source: SourceLite | undefined = resolvePreloadedOutcomeSource(
    preloaded,
    outcomeMode
  );

  if (!source) {
    source =
      (await fallbackFetchOutcomeSource({
        organizationId: params.organizationId,
        mode: outcomeMode,
        ownerUserEmail: params.outcomeSourceOwnerEmail,
      })) ?? undefined;
  }

  const rawSalesCta = String(salesConfig.callToActionUrl || "").trim();
  const rawFallbackCta = String(params.fallbackCtaUrl || "").trim();
  const rawTieredCta = rawSalesCta || rawFallbackCta;
  const tieredCtaUrl = resolveWidgetCtaUrl(rawTieredCta) || undefined;

  if (salesConfig.mode === "product") {
    const loaded = source ? loadProductRowsFromSource(source) : null;
    const csvRows = loaded?.csvRows ?? [];
    let products = loaded?.products ?? [];
    if (products.length === 0 && tieredCtaUrl) {
      products = [
        {
          id: `${source?.id ?? "sales-profile"}:cta`,
          name: source ? guessProductNameFromProse(String(source.content || "")) : "Tuote",
          price: undefined,
          url: tieredCtaUrl,
          description: undefined,
        },
      ];
    }
    let catalogFallbackUrl =
      resolveWidgetCtaUrl(String(source?.source_url ?? "").trim()) || undefined;
    if (!catalogFallbackUrl && products[0]?.url) {
      catalogFallbackUrl =
        resolveWidgetCtaUrl(String(products[0].url || "").trim()) || undefined;
    }

    return {
      mode: "product",
      callToActionLabel: salesConfig.callToActionLabel,
      callToActionUrl: tieredCtaUrl,
      catalogFallbackUrl,
      summaryText:
        products.length > 0
          ? `Products source loaded (${products.length} rows). Recommend 1-2 best-fit options.`
          : "No products CSV rows available. Keep conversation helpful and ask one practical qualifier.",
      products,
    };
  }

  let bookings = source ? parseBookingsFromSource(source) : [];
  const bookProfileCta = tieredCtaUrl || "";
  if (bookings.length === 0 && bookProfileCta) {
    bookings = [
      {
        id: `${source?.id ?? "sales-profile"}:cta`,
        name: source ? guessTitleFromProse(String(source.content || ""), "Varaus") : "Varaus",
        url: bookProfileCta,
        description: undefined,
      },
    ];
  }
  const catalogFallbackUrl = String(source?.source_url ?? "").trim() || undefined;
  const summaryText = tieredCtaUrl
    ? bookings.length > 0
      ? `Booking CTA uses the URL from workspace settings. Optional Knowledge rows (${bookings.length}) can still inform suggestions.`
      : "Booking CTA uses the URL from workspace settings. Guide naturally toward booking when appropriate."
    : bookings.length > 0
      ? "No booking URL in workspace settings yet; optional Knowledge booking rows can still inform suggestions. Configure a direct booking URL in Outcome settings for the widget button."
      : "Set a booking URL in Outcome settings for the widget CTA. Keep conversation helpful and ask one practical qualifier.";
  return {
    mode: "booking",
    callToActionLabel: salesConfig.callToActionLabel,
    callToActionUrl: tieredCtaUrl,
    catalogFallbackUrl,
    summaryText,
    bookings,
  };
}
