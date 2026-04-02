import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { buildRagContext } from "@/lib/build-rag-context";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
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
    const query = clean(
      url.searchParams.get("q") || "pricing products booking faq company info policies",
      300
    );

    const sources = await db
      .select({
        id: knowledge_source.id,
        name: knowledge_source.name,
        content: knowledge_source.content,
        source_url: knowledge_source.source_url,
        declared_type: knowledge_source.type,
      })
      .from(knowledge_source)
      .where(
        and(
          eq(knowledge_source.organization_id, organizationId),
          sql`coalesce(${knowledge_source.status}, 'active') = 'active'`
        )
      )
      .limit(80);

    const rag = buildRagContext({
      sources: sources.map((source) => ({
        id: source.id,
        name: source.name,
        content: source.content,
        source_url: source.source_url,
        declared_type: source.declared_type || null,
      })),
      userMessage: query,
      recentUserContext: "",
      outcomeMode: "none",
      maxChunks: 12,
    });

    return NextResponse.json({
      ok: true,
      query,
      source_count: sources.length,
      source_list: rag.sourceDebug,
      source_type_distribution: rag.sourceTypeDistribution,
      confidence: rag.confidence,
      selected_top_chunks: rag.selectedChunks.slice(0, 12).map((chunk) => ({
        id: chunk.id,
        source_id: chunk.sourceId,
        source_name: chunk.sourceName,
        source_type: chunk.sourceType,
        title: chunk.title,
        score: chunk.score,
        reasons: chunk.reasons,
        preview: clean(chunk.content, 280),
      })),
      built_context_preview: clean(rag.context, 4000),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to run RAG debug",
        message: clean(error?.message || "Unknown error", 220),
      },
      { status: 500 }
    );
  }
}
