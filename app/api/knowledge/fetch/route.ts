import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { resolveActiveOrganizationContext, ensureOrganizationColumns } from "@/lib/organization-context";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    await ensureOrganizationColumns();
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const sources = await db
      .select()
      .from(knowledge_source)
      .where(
        and(
          eq(knowledge_source.user_email, orgCtx.userEmail),
          eq(knowledge_source.organization_id, orgCtx.activeOrganizationId)
        )
      );

    return NextResponse.json({ sources }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "Unknown error");
    if (process.env.NODE_ENV !== "production") {
      console.error("[KNOWLEDGE API] Failed to fetch sources", { message });
    }
    return NextResponse.json(
      { error: "Failed to fetch knowledge sources", message },
      { status: 500 }
    );
  }
}
