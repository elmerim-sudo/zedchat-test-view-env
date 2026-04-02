import type { SalesMemory } from "@/lib/extract-sales-memory";
import type { RagChunk } from "@/lib/chunk-knowledge-source";
import type { SalesOutcomeMode } from "@/lib/load-chatbot-sales-config";

export type ScoredRagChunk = RagChunk & {
  score: number;
  reasons: string[];
};

function normalize(text: string) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text: string) {
  return normalize(text)
    .split(" ")
    .filter((token) => token.length > 2);
}

function countMatches(needleTokens: string[], haystack: string) {
  const h = normalize(haystack);
  return needleTokens.filter((token) => h.includes(token)).length;
}

function detectQueryFocus(text: string) {
  const n = normalize(text);
  if (/\b(price|pricing|hinta|maksaa|budget)\b/.test(n)) return "pricing";
  if (/\b(product|tuote|option|paketti|catalog)\b/.test(n)) return "products";
  if (/\b(book|booking|appointment|varaa|demo|call)\b/.test(n)) return "booking";
  if (/\b(privacy|terms|policy|refund|return)\b/.test(n)) return "policies";
  if (/\b(company|about|yritys|meistä|team)\b/.test(n)) return "company_info";
  if (/\?/.test(text) || /\b(question|kysymys|miten|how|what)\b/.test(n)) return "faq";
  return "general";
}

export function scoreRagChunks(input: {
  chunks: RagChunk[];
  userMessage: string;
  recentUserContext?: string;
  salesMemory?: SalesMemory;
  outcomeMode?: SalesOutcomeMode;
}): ScoredRagChunk[] {
  const currentTokens = tokens(input.userMessage);
  const recentTokens = tokens(input.recentUserContext || "");
  const memoryTokens = tokens(
    `${input.salesMemory?.goal || ""} ${input.salesMemory?.useCase || ""} ${
      input.salesMemory?.painPoint || ""
    } ${input.salesMemory?.preferredOutcome || ""}`
  );
  const focus = detectQueryFocus(`${input.userMessage} ${input.recentUserContext || ""}`);
  const userPhrase = normalize(input.userMessage).slice(0, 140);
  const isQuestion = /\?/.test(input.userMessage);

  return input.chunks
    .map((chunk) => {
      let score = 0;
      const reasons: string[] = [];
      const combined = `${chunk.title}\n${chunk.content}\n${chunk.sourceName}`;

      const phraseMatch = userPhrase.length > 8 && normalize(combined).includes(userPhrase);
      if (phraseMatch) {
        score += 7;
        reasons.push("exact_phrase_match");
      }

      const currentMatchCount = countMatches(currentTokens, combined);
      if (currentMatchCount > 0) {
        score += currentMatchCount * 2.8;
        reasons.push("current_message_match");
      }

      const recentMatchCount = countMatches(recentTokens, combined);
      if (recentMatchCount > 0) {
        score += recentMatchCount * 1.5;
        reasons.push("recent_context_match");
      }

      const memoryMatchCount = countMatches(memoryTokens, combined);
      if (memoryMatchCount > 0) {
        score += memoryMatchCount * 1.8;
        reasons.push("sales_memory_match");
      }

      const densityBase = Math.max(tokens(chunk.content).length, 8);
      const density = currentMatchCount / densityBase;
      if (density > 0.1) {
        score += Math.min(4, density * 20);
        reasons.push("keyword_density");
      }

      if (focus === chunk.sourceType) {
        score += 4;
        reasons.push("source_type_focus_match");
      }

      if (chunk.sourceType === "trusted_document") {
        score += 1.2;
        reasons.push("trusted_document_bias");
      }

      if (input.outcomeMode === "product" && chunk.sourceType === "products") {
        score += 3;
        reasons.push("outcome_mode_product_boost");
      }
      if (input.outcomeMode === "booking" && chunk.sourceType === "booking") {
        score += 3;
        reasons.push("outcome_mode_booking_boost");
      }

      if (isQuestion && chunk.kind === "faq_qa") {
        score += 2;
        reasons.push("qa_suitability");
      }
      if (focus === "pricing" && chunk.kind === "pricing_line") {
        score += 2.2;
        reasons.push("pricing_line_suitability");
      }

      return {
        ...chunk,
        score: Number(score.toFixed(2)),
        reasons: reasons.slice(0, 6),
      } satisfies ScoredRagChunk;
    })
    .sort((a, b) => b.score - a.score);
}
