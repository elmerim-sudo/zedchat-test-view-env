import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatLeads } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";

function clampLimit(value: string | null, fallback = 20) {
  const parsed = Number(value || "");
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(1, Math.min(20, Math.floor(parsed)));
}

export async function GET(req: Request) {
  try {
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

    const url = new URL(req.url);
    const limit = clampLimit(url.searchParams.get("limit"), 20);
    const rows = await db
      .select({
        id: chatLeads.id,
        email: chatLeads.email,
        name: chatLeads.name,
        delivery_status: chatLeads.delivery_status,
        created_at: chatLeads.created_at,
        delivered_at: chatLeads.delivered_at,
        delivery_error: chatLeads.delivery_error,
      })
      .from(chatLeads)
      .where(eq(chatLeads.organization_id, organizationId))
      .orderBy(desc(chatLeads.created_at))
      .limit(limit);

    return NextResponse.json({
      leads: rows.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        status: row.delivery_status,
        created_at: row.created_at,
        delivered_at: row.delivered_at,
        delivery_error: row.delivery_error,
      })),
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to load leads", message: String(error?.message || "").slice(0, 300) },
      { status: 500 }
    );
  }
}
