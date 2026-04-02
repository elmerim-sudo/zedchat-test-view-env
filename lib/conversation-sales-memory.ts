import { db } from "@/db/client";
import { conversation } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { parseSalesMemory, type SalesMemory } from "@/lib/extract-sales-memory";

let salesMemoryColumnEnsured = false;

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function ensureConversationSalesMemoryColumn() {
  if (salesMemoryColumnEnsured) return;
  await db.execute(sql`
    ALTER TABLE "conversation"
    ADD COLUMN IF NOT EXISTS "sales_memory_json" text;
  `);
  salesMemoryColumnEnsured = true;
}

export async function updateConversationSalesMemory(params: {
  conversationId: string;
  memory: SalesMemory;
}) {
  await ensureConversationSalesMemoryColumn();
  await db
    .update(conversation)
    .set({
      sales_memory_json: clean(JSON.stringify(params.memory || {}), 12000),
    })
    .where(eq(conversation.id, clean(params.conversationId, 120)));
}

export async function loadConversationSalesMemory(conversationId: string): Promise<SalesMemory> {
  await ensureConversationSalesMemoryColumn();
  const [row] = await db
    .select({ sales_memory_json: conversation.sales_memory_json })
    .from(conversation)
    .where(eq(conversation.id, clean(conversationId, 120)))
    .limit(1);
  return parseSalesMemory(row?.sales_memory_json || null);
}
