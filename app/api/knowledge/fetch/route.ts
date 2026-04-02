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

    if (process.env.NODE_ENV !== "production") {
      console.info("[KB DEBUG] source_list", {
        sourceIds: sources.map((s) => s.id),
        names: sources.map((s) => s.name),
        contentPreview: sources.map((s) => ({
          id: s.id,
          preview: String(s.content || "").slice(0, 120),
        })),
        organizationId: orgCtx.activeOrganizationId,
        userEmail: orgCtx.userEmail,
      });
      for (const source of sources) {
        console.info("[KB DEBUG] db_read", {
          sourceId: source.id,
          returnedContent: source.content,
        });
      }
    }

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
