import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { conversation } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import {
  ensureConversationSalesMemoryColumn,
  loadConversationSalesMemory,
} from "@/lib/conversation-sales-memory";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function GET(req: Request) {
  try {
    await ensureConversationSalesMemoryColumn();
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId = orgCtx?.activeOrganizationId || null;
    if (!organizationId) {
      return NextResponse.json({ error: "Missing active workspace" }, { status: 400 });
    }

    const canManage = await hasSmtpAdminAccess(sessionUser.email, organizationId);
    if (!canManage) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const requestUrl = new URL(req.url);
    const requestedConversationId = clean(
      requestUrl.searchParams.get("conversation_id"),
      120
    );

    const [row] = requestedConversationId
      ? await db
          .select({
            id: conversation.id,
            created_at: conversation.created_at,
            sales_memory_json: conversation.sales_memory_json,
          })
          .from(conversation)
          .where(
            and(
              eq(conversation.organization_id, organizationId),
              eq(conversation.id, requestedConversationId)
            )
          )
          .limit(1)
      : await db
          .select({
            id: conversation.id,
            created_at: conversation.created_at,
            sales_memory_json: conversation.sales_memory_json,
          })
          .from(conversation)
          .where(
            and(
              eq(conversation.organization_id, organizationId),
              sql`${conversation.sales_memory_json} IS NOT NULL`
            )
          )
          .orderBy(desc(conversation.created_at))
          .limit(1);

    if (!row?.id) {
      return NextResponse.json({
        conversation_id: null,
        created_at: null,
        sales_memory: null,
      });
    }

    const memory = await loadConversationSalesMemory(row.id);
    return NextResponse.json({
      conversation_id: row.id,
      created_at: row.created_at || null,
      sales_memory: memory,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to load conversation memory",
        message: clean(error?.message || "Unknown error", 220),
      },
      { status: 500 }
    );
  }
}
