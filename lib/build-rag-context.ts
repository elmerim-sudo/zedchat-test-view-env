import { chunkKnowledgeSource, type KnowledgeSourceForRag } from "@/lib/chunk-knowledge-source";
import { scoreRagChunks, type ScoredRagChunk } from "@/lib/score-rag-chunks";
import type { SalesMemory } from "@/lib/extract-sales-memory";
import type { SalesOutcomeMode } from "@/lib/load-chatbot-sales-config";
import type { KnowledgeSourceType } from "@/lib/infer-knowledge-source-type";

type RetrievalConfidenceLevel = "strong" | "weak";

type RetrievalConfidence = {
  level: RetrievalConfidenceLevel;
  topScore: number;
  selectedChunkCount: number;
  reason: string;
};

type RagSourceDebug = {
  id: string;
  name: string;
  inferred_type: KnowledgeSourceType;
  declared_type?: string | null;
  chunk_count: number;
};

const SECTION_ORDER: KnowledgeSourceType[] = [
  "company_info",
  "faq",
  "pricing",
  "products",
  "booking",
  "policies",
  "trusted_document",
  "general",
];

function sectionLabel(type: KnowledgeSourceType) {
  if (type === "company_info") return "COMPANY INFO";
  if (type === "faq") return "FAQ";
  if (type === "pricing") return "PRICING";
  if (type === "products") return "PRODUCTS";
  if (type === "booking") return "BOOKING";
  if (type === "policies") return "POLICIES";
  if (type === "trusted_document") return "TRUSTED DOCUMENTS";
  return "OTHER RELEVANT CONTEXT";
}

function buildContextText(selectedChunks: ScoredRagChunk[]) {
  const grouped = new Map<KnowledgeSourceType, ScoredRagChunk[]>();
  for (const chunk of selectedChunks) {
    const list = grouped.get(chunk.sourceType) || [];
    list.push(chunk);
    grouped.set(chunk.sourceType, list);
  }

  const blocks: string[] = [];
  for (const type of SECTION_ORDER) {
    const chunks = grouped.get(type);
    if (!chunks || chunks.length === 0) continue;
    const content = chunks
      .map(
        (chunk) =>
          `- [${chunk.sourceName}] ${chunk.title}\n  ${chunk.content.replace(/\n+/g, " ").trim()}`
      )
      .join("\n");
    blocks.push(`${sectionLabel(type)}\n${content}`);
  }
  return blocks.join("\n\n").trim();
}

function toConfidence(scored: ScoredRagChunk[], selected: ScoredRagChunk[]): RetrievalConfidence {
  const topScore = scored[0]?.score || 0;
  if (selected.length < 2) {
    return {
      level: "weak",
      topScore,
      selectedChunkCount: selected.length,
      reason: "Very few relevant chunks",
    };
  }
  if (topScore < 4.5) {
    return {
      level: "weak",
      topScore,
      selectedChunkCount: selected.length,
      reason: "Low top relevance score",
    };
  }
  return {
    level: "strong",
    topScore,
    selectedChunkCount: selected.length,
    reason: "Enough relevant chunks with strong top score",
  };
}

export function buildRagContext(input: {
  sources: KnowledgeSourceForRag[];
  userMessage: string;
  recentUserContext?: string;
  salesMemory?: SalesMemory;
  outcomeMode?: SalesOutcomeMode;
  maxChunks?: number;
}) {
  const sourceDebug: RagSourceDebug[] = [];
  const allChunks: ReturnType<typeof chunkKnowledgeSource>["chunks"] = [];
  const sourceTypeDistribution: Record<KnowledgeSourceType, number> = {
    faq: 0,
    company_info: 0,
    pricing: 0,
    products: 0,
    booking: 0,
    policies: 0,
    trusted_document: 0,
    general: 0,
  };

  for (const source of input.sources || []) {
    const chunked = chunkKnowledgeSource(source);
    sourceTypeDistribution[chunked.inferredType] += 1;
    sourceDebug.push({
      id: source.id,
      name: source.name,
      inferred_type: chunked.inferredType,
      declared_type: source.declared_type || null,
      chunk_count: chunked.chunks.length,
    });
    allChunks.push(...chunked.chunks);
  }

  const scored = scoreRagChunks({
    chunks: allChunks,
    userMessage: input.userMessage,
    recentUserContext: input.recentUserContext,
    salesMemory: input.salesMemory,
    outcomeMode: input.outcomeMode,
  });

  const maxChunks = Math.min(Math.max(Number(input.maxChunks || 10), 4), 16);
  const perTypeCap = 4;
  const typeCounter = new Map<KnowledgeSourceType, number>();
  const selected: ScoredRagChunk[] = [];

  for (const chunk of scored) {
    if (selected.length >= maxChunks) break;
    const used = typeCounter.get(chunk.sourceType) || 0;
    if (used >= perTypeCap) continue;
    selected.push(chunk);
    typeCounter.set(chunk.sourceType, used + 1);
  }

  const context = buildContextText(selected);
  const confidence = toConfidence(scored, selected);
  const relevantSourceCount = new Set(selected.map((chunk) => chunk.sourceId)).size;

  return {
    context,
    confidence,
    selectedChunks: selected,
    scoredChunks: scored,
    sourceTypeDistribution,
    relevantSourceCount,
    sourceDebug,
  };
}
