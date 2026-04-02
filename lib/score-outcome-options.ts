import type { LoadedChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import type { SalesMemory } from "@/lib/extract-sales-memory";

type OutcomeMode = "product" | "booking";

type ProductOption = {
  id?: string;
  name: string;
  url?: string;
  description?: string;
  price?: string;
};

type BookingOption = {
  id?: string;
  name: string;
  url?: string;
  description?: string;
};

export type RankedOutcomeOption = {
  id?: string;
  name: string;
  url?: string;
  description?: string;
  price?: string;
  score: number;
  reason: string;
};

type ScoreOutcomeOptionsInput =
  | {
      mode: "product";
      userMessage: string;
      recentConversationContext?: string;
      options: ProductOption[];
      salesConfig?: LoadedChatbotSalesConfig;
      salesMemory?: SalesMemory;
      limit?: number;
    }
  | {
      mode: "booking";
      userMessage: string;
      recentConversationContext?: string;
      options: BookingOption[];
      salesConfig?: LoadedChatbotSalesConfig;
      salesMemory?: SalesMemory;
      limit?: number;
    };

function normalize(text: string): string {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string) {
  return normalize(text)
    .split(" ")
    .filter((token) => token.length > 2);
}

function uniqueTokens(text: string) {
  return Array.from(new Set(tokenize(text)));
}

function parsePriceNumber(price: string | undefined): number | null {
  const raw = String(price || "").replace(",", ".");
  const match = raw.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function isPriceSignal(text: string) {
  const n = normalize(text);
  return /\b(hinta|hinnoittelu|maksaa|price|pricing|budget|budjetti|cheap|edullinen|expensive|kallis)\b/.test(
    n
  );
}

function isLowPricePreference(text: string) {
  const n = normalize(text);
  return /\b(cheap|budget|edull|halpa|affordable)\b/.test(n);
}

function isPremiumPreference(text: string) {
  const n = normalize(text);
  return /\b(premium|laadukas|paras|best|advanced|pro)\b/.test(n);
}

function collectTopTokensMatch(tokens: string[], haystack: string) {
  const target = normalize(haystack);
  const matched = tokens.filter((token) => target.includes(token));
  return {
    count: matched.length,
    matched: matched.slice(0, 3),
  };
}

function toReason(params: {
  mode: OutcomeMode;
  nameMatches: string[];
  descMatches: string[];
  recentMatches: string[];
  priceSignalMatched: boolean;
  outcomeMatches: string[];
  hasPrice: boolean;
}) {
  if (params.nameMatches.length > 0) {
    return `Matches your keywords: ${params.nameMatches.join(", ")}.`;
  }
  if (params.descMatches.length > 0) {
    return `Fits your need around ${params.descMatches.join(", ")}.`;
  }
  if (params.recentMatches.length > 0) {
    return `Matches earlier context: ${params.recentMatches.join(", ")}.`;
  }
  if (params.priceSignalMatched && params.hasPrice) {
    return "Has clear pricing context for your question.";
  }
  if (params.outcomeMatches.length > 0) {
    return `Supports your goal: ${params.outcomeMatches.join(", ")}.`;
  }
  return params.mode === "product"
    ? "Closest overall fit based on your current message."
    : "Closest booking fit based on your current message.";
}

export function scoreOutcomeOptions(input: ScoreOutcomeOptionsInput): RankedOutcomeOption[] {
  const options = Array.isArray(input.options) ? input.options : [];
  if (options.length === 0) return [];

  const userTokens = uniqueTokens(input.userMessage);
  const recentTokens = uniqueTokens(input.recentConversationContext || "");
  const outcomeTokens = uniqueTokens(
    `${input.salesConfig?.mainOutcome || ""} ${input.salesConfig?.targetAudience || ""}`
  );
  const memoryTokens = uniqueTokens(
    `${input.salesMemory?.goal || ""} ${input.salesMemory?.useCase || ""} ${
      input.salesMemory?.painPoint || ""
    } ${input.salesMemory?.preferredOutcome || ""} ${input.salesMemory?.currentMethod || ""} ${
      input.salesMemory?.budgetSignal || ""
    }`
  );

  const hasPriceIntent = input.mode === "product" && isPriceSignal(input.userMessage);
  const lowPricePref = input.mode === "product" && isLowPricePreference(input.userMessage);
  const premiumPref = input.mode === "product" && isPremiumPreference(input.userMessage);

  const priceValues =
    input.mode === "product"
      ? (options as ProductOption[])
          .map((item) => parsePriceNumber(item.price))
          .filter((value): value is number => value !== null)
      : [];
  const minPrice = priceValues.length ? Math.min(...priceValues) : null;
  const maxPrice = priceValues.length ? Math.max(...priceValues) : null;

  const ranked = options.map((option) => {
    const name = String(option.name || "");
    const description = String(option.description || "");
    const optionPrice =
      input.mode === "product" ? String((option as ProductOption).price || "") : "";

    let score = 0;

    const nameMatch = collectTopTokensMatch(userTokens, name);
    const descMatch = collectTopTokensMatch(userTokens, description);
    const recentMatch = collectTopTokensMatch(
      recentTokens,
      `${name} ${description} ${optionPrice}`
    );
    const outcomeMatch = collectTopTokensMatch(outcomeTokens, `${name} ${description}`);
    const memoryMatch = collectTopTokensMatch(memoryTokens, `${name} ${description} ${optionPrice}`);

    score += nameMatch.count * 4;
    score += descMatch.count * 3;
    score += recentMatch.count * 2;
    score += outcomeMatch.count * 1.5;
    score += memoryMatch.count * 2;

    if (input.mode === "booking") {
      const bookingNeed = /\b(varaa|aika|booking|book|call|demo|session|appointment)\b/.test(
        normalize(input.userMessage)
      );
      if (bookingNeed) score += 2;
    }

    let priceSignalMatched = false;
    if (input.mode === "product") {
      const productOption = option as ProductOption;
      const numericPrice = parsePriceNumber(productOption.price);
      if (hasPriceIntent && productOption.price) {
        score += 2;
        priceSignalMatched = true;
      }
      if (numericPrice !== null && minPrice !== null && maxPrice !== null && maxPrice > minPrice) {
        if (lowPricePref && numericPrice <= minPrice + (maxPrice - minPrice) * 0.35) {
          score += 2.5;
          priceSignalMatched = true;
        }
        if (premiumPref && numericPrice >= minPrice + (maxPrice - minPrice) * 0.65) {
          score += 2.5;
          priceSignalMatched = true;
        }
      }
    }

    score += 0.1;
    const reason = toReason({
      mode: input.mode,
      nameMatches: nameMatch.matched,
      descMatches: descMatch.matched,
      recentMatches: recentMatch.matched,
      priceSignalMatched,
      outcomeMatches: outcomeMatch.matched,
      hasPrice: Boolean((option as ProductOption).price),
    });

    return {
      id: option.id,
      name,
      url: option.url,
      description: option.description,
      price: (option as ProductOption).price,
      score: Number(score.toFixed(2)),
      reason,
    } satisfies RankedOutcomeOption;
  });

  const limit = Math.min(Math.max(Math.floor(Number(input.limit || 3)), 1), 6);
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit);
}
