import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { parseSimpleCsv } from "@/lib/parse-simple-csv";

export type OutcomeSourceValidation = {
  mode: "product" | "booking";
  found: boolean;
  rowCount: number;
  sourceName?: string;
  errors?: string[];
};

async function findSource(organizationId: string, mode: "product" | "booking") {
  const names = mode === "product" ? ["products", "products.csv"] : ["booking", "booking.csv"];
  const [row] = await db
    .select({
      id: knowledge_source.id,
      name: knowledge_source.name,
      content: knowledge_source.content,
    })
    .from(knowledge_source)
    .where(
      and(
        eq(knowledge_source.organization_id, organizationId),
        or(
          eq(sql`lower(${knowledge_source.name})`, names[0]),
          eq(sql`lower(${knowledge_source.name})`, names[1])
        )
      )
    )
    .limit(1);
  return row ?? null;
}

export async function validateOutcomeSource(params: {
  organizationId: string;
  mode: "product" | "booking";
}): Promise<OutcomeSourceValidation> {
  const source = await findSource(params.organizationId, params.mode);
  if (!source) {
    return {
      mode: params.mode,
      found: false,
      rowCount: 0,
      errors: [`${params.mode === "product" ? "Products" : "Booking"} source missing`],
    };
  }

  try {
    const rows = parseSimpleCsv(String(source.content || ""));
    return {
      mode: params.mode,
      found: true,
      rowCount: rows.length,
      sourceName: source.name || undefined,
      errors: rows.length === 0 ? ["CSV parsed but no rows found"] : undefined,
    };
  } catch (error: any) {
    return {
      mode: params.mode,
      found: true,
      rowCount: 0,
      sourceName: source.name || undefined,
      errors: [String(error?.message || "Failed to parse CSV").slice(0, 300)],
    };
  }
}
