import { parseSimpleCsv } from "@/lib/parse-simple-csv";
import { inferKnowledgeSourceType, type KnowledgeSourceType } from "@/lib/infer-knowledge-source-type";

export type KnowledgeSourceForRag = {
  id: string;
  name: string;
  content: string | null;
  source_url?: string | null;
  declared_type?: string | null;
};

export type RagChunk = {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: KnowledgeSourceType;
  title: string;
  content: string;
  kind: "text" | "faq_qa" | "pricing_line" | "structured_row";
};

function clean(text: string, max = 800) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function splitParagraphs(content: string) {
  return String(content || "")
    .split(/\n{2,}/)
    .map((part) => clean(part, 1200))
    .filter(Boolean);
}

function chunkPlainText(source: KnowledgeSourceForRag, sourceType: KnowledgeSourceType): RagChunk[] {
  const paragraphs = splitParagraphs(String(source.content || ""));
  const chunks: RagChunk[] = [];
  let buffer = "";
  let idx = 0;
  for (const paragraph of paragraphs) {
    const next = buffer ? `${buffer}\n\n${paragraph}` : paragraph;
    if (next.length > 700 && buffer) {
      idx += 1;
      chunks.push({
        id: `${source.id}:text:${idx}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType,
        title: `${source.name} #${idx}`,
        content: buffer,
        kind: "text",
      });
      buffer = paragraph;
    } else {
      buffer = next;
    }
  }
  if (buffer) {
    idx += 1;
    chunks.push({
      id: `${source.id}:text:${idx}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceType,
      title: `${source.name} #${idx}`,
      content: buffer,
      kind: "text",
    });
  }
  if (chunks.length === 0) {
    chunks.push({
      id: `${source.id}:text:1`,
      sourceId: source.id,
      sourceName: source.name,
      sourceType,
      title: source.name,
      content: clean(String(source.content || ""), 700),
      kind: "text",
    });
  }
  return chunks;
}

function chunkFaq(source: KnowledgeSourceForRag): RagChunk[] {
  const lines = String(source.content || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const chunks: RagChunk[] = [];
  let question = "";
  let answer = "";
  let idx = 0;
  for (const line of lines) {
    if (/^(q:|question:|kysymys:)/i.test(line)) {
      if (question || answer) {
        idx += 1;
        chunks.push({
          id: `${source.id}:faq:${idx}`,
          sourceId: source.id,
          sourceName: source.name,
          sourceType: "faq",
          title: clean(question.replace(/^(q:|question:|kysymys:)\s*/i, ""), 180) || `FAQ ${idx}`,
          content: clean(`${question}\n${answer}`, 900),
          kind: "faq_qa",
        });
      }
      question = line;
      answer = "";
      continue;
    }
    if (/^(a:|answer:|vastaus:)/i.test(line)) {
      answer = `${answer}\n${line}`.trim();
      continue;
    }
    if (!question) question = `Q: ${line}`;
    else answer = `${answer}\n${line}`.trim();
  }
  if (question || answer) {
    idx += 1;
    chunks.push({
      id: `${source.id}:faq:${idx}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceType: "faq",
      title: clean(question.replace(/^(q:|question:|kysymys:)\s*/i, ""), 180) || `FAQ ${idx}`,
      content: clean(`${question}\n${answer}`, 900),
      kind: "faq_qa",
    });
  }
  return chunks.length ? chunks : chunkPlainText(source, "faq");
}

function chunkPricing(source: KnowledgeSourceForRag): RagChunk[] {
  const lines = String(source.content || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const chunks: RagChunk[] = [];
  let idx = 0;
  for (const line of lines) {
    if (/(€|eur|\$|\bprice\b|\bhinta\b|\bmonthly\b|\byearly\b|\bplan\b|\btier\b)/i.test(line)) {
      idx += 1;
      chunks.push({
        id: `${source.id}:pricing:${idx}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType: "pricing",
        title: `${source.name} price ${idx}`,
        content: clean(line, 600),
        kind: "pricing_line",
      });
    }
  }
  return chunks.length ? chunks : chunkPlainText(source, "pricing");
}

function chunkStructuredCsv(source: KnowledgeSourceForRag, sourceType: "products" | "booking"): RagChunk[] {
  const rows = parseSimpleCsv(String(source.content || ""));
  return rows
    .map((row, idx) => {
      const name = String(
        row.name || row.product || row.service || row.title || row.option || `Row ${idx + 1}`
      ).trim();
      const content = Object.entries(row)
        .map(([key, value]) => `${key}: ${String(value || "").trim()}`)
        .join(" | ");
      return {
        id: `${source.id}:${sourceType}:${idx + 1}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType,
        title: name.slice(0, 180),
        content: clean(content, 900),
        kind: "structured_row" as const,
      };
    })
    .filter((chunk) => Boolean(chunk.content));
}

export function chunkKnowledgeSource(source: KnowledgeSourceForRag): {
  inferredType: KnowledgeSourceType;
  chunks: RagChunk[];
} {
  const inferredType = inferKnowledgeSourceType({
    name: source.name,
    content: source.content,
    declaredType: source.declared_type,
  });

  if (inferredType === "products") {
    return {
      inferredType,
      chunks: chunkStructuredCsv(source, "products"),
    };
  }
  if (inferredType === "booking") {
    return {
      inferredType,
      chunks: chunkStructuredCsv(source, "booking"),
    };
  }
  if (inferredType === "faq") {
    return {
      inferredType,
      chunks: chunkFaq(source),
    };
  }
  if (inferredType === "pricing") {
    return {
      inferredType,
      chunks: chunkPricing(source),
    };
  }
  return {
    inferredType,
    chunks: chunkPlainText(source, inferredType),
  };
}
