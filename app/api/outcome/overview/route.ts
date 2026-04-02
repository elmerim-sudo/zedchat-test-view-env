import { NextResponse } from "next/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, chatCtaEvents, chatLeads, knowledge_source } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { loadChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import { ensureChatCtaEventsTable } from "@/lib/cta-events";
import { validateOutcomeSource } from "@/lib/validate-outcome-sources";
import { buildRagContext } from "@/lib/build-rag-context";

function toRecommendationReadiness(params: { found: boolean; rowCount: number }) {
  if (!params.found || params.rowCount <= 0) return "missing" as const;
  if (params.rowCount < 5) return "weak" as const;
  return "ready" as const;
}

export async function GET() {
  try {
    await ensureChatCtaEventsTable();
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

    const [chatbot] = await db
      .select({
        id: chatBotMetadata.id,
        sales_outcome_enabled: chatBotMetadata.sales_outcome_enabled,
        sales_outcome_mode: chatBotMetadata.sales_outcome_mode,
        sales_profile_json: chatBotMetadata.sales_profile_json,
      })
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.organization_id, organizationId))
      .limit(1);

    if (!chatbot?.id) {
      return NextResponse.json({
        outcome: {
          enabled: false,
          mode: "none",
          health_status: "Outcome mode disabled",
        },
        sources: {
          products: { found: false, rowCount: 0, errors: ["Products source missing"] },
          booking: { found: false, rowCount: 0, errors: ["Booking source missing"] },
        },
        recommendation_readiness: {
          product: "missing",
          booking: "missing",
        },
        retrieval_quality: {
          readiness: "weak",
          relevant_source_count: 0,
          selected_chunk_count: 0,
          source_type_distribution: {},
        },
        recent_cta_events: [],
        summary: {
          cta_shown_count: 0,
          cta_clicked_count: 0,
          lead_count: 0,
        },
      });
    }

    const salesConfig = await loadChatbotSalesConfig({
      preloadedMetadata: {
        sales_outcome_enabled: chatbot.sales_outcome_enabled,
        sales_outcome_mode: chatbot.sales_outcome_mode,
        sales_profile_json: chatbot.sales_profile_json,
      },
    });

    const [productsValidation, bookingValidation, recentEvents, eventCountRows, leadCountRows, sourceRows] =
      await Promise.all([
        validateOutcomeSource({ organizationId, mode: "product" }),
        validateOutcomeSource({ organizationId, mode: "booking" }),
        db
          .select({
            id: chatCtaEvents.id,
            event_type: chatCtaEvents.event_type,
            cta_type: chatCtaEvents.cta_type,
            cta_label: chatCtaEvents.cta_label,
            cta_url: chatCtaEvents.cta_url,
            source_mode: chatCtaEvents.source_mode,
            created_at: chatCtaEvents.created_at,
          })
          .from(chatCtaEvents)
          .where(eq(chatCtaEvents.organization_id, organizationId))
          .orderBy(desc(chatCtaEvents.created_at))
          .limit(20),
        db
          .select({
            event_type: chatCtaEvents.event_type,
            count: sql<number>`count(*)::int`,
          })
          .from(chatCtaEvents)
          .where(eq(chatCtaEvents.organization_id, organizationId))
          .groupBy(chatCtaEvents.event_type),
        db
          .select({
            count: sql<number>`count(*)::int`,
          })
          .from(chatLeads)
          .where(eq(chatLeads.organization_id, organizationId)),
        db
          .select({
            id: knowledge_source.id,
            name: knowledge_source.name,
            content: knowledge_source.content,
            source_url: knowledge_source.source_url,
            declared_type: knowledge_source.type,
          })
          .from(knowledge_source)
          .where(eq(knowledge_source.organization_id, organizationId))
          .limit(60),
      ]);

    const ragDiagnostic = buildRagContext({
      sources: sourceRows.map((source) => ({
        id: source.id,
        name: source.name,
        content: source.content,
        source_url: source.source_url,
        declared_type: source.declared_type || null,
      })),
      userMessage: "pricing products booking faq company info policies",
      recentUserContext: "",
      outcomeMode: salesConfig.mode,
      maxChunks: 8,
    });

    const productRecommendationReadiness = toRecommendationReadiness({
      found: productsValidation.found,
      rowCount: Number(productsValidation.rowCount || 0),
    });
    const bookingRecommendationReadiness = toRecommendationReadiness({
      found: bookingValidation.found,
      rowCount: Number(bookingValidation.rowCount || 0),
    });

    const shownCount =
      eventCountRows.find((row) => String(row.event_type) === "shown")?.count ?? 0;
    const clickedCount =
      eventCountRows.find((row) => String(row.event_type) === "clicked")?.count ?? 0;
    const leadCount = leadCountRows[0]?.count ?? 0;

    let healthStatus = "Outcome mode disabled";
    if (!salesConfig.enabled || salesConfig.mode === "none") {
      healthStatus = "Outcome mode disabled";
    } else if (salesConfig.mode === "lead") {
      healthStatus = "Lead mode active and ready";
    } else if (salesConfig.mode === "product") {
      healthStatus = productsValidation.found
        ? "Product mode active, Products source found"
        : "Product mode active, but Products source missing";
    } else if (salesConfig.mode === "booking") {
      healthStatus = bookingValidation.found
        ? "Booking mode active, Booking source found"
        : "Booking mode active, but Booking source missing";
    }

    return NextResponse.json({
      outcome: {
        enabled: salesConfig.enabled,
        mode: salesConfig.mode,
        lead_magnet: salesConfig.leadMagnet || null,
        lead_destination_email: salesConfig.leadDestinationEmail || null,
        target_audience: salesConfig.targetAudience || null,
        main_outcome: salesConfig.mainOutcome || null,
        cta_label: salesConfig.callToActionLabel || null,
        cta_secondary_label: salesConfig.callToActionSecondaryLabel || null,
        cta_url: salesConfig.callToActionUrl || null,
        health_status: healthStatus,
      },
      sources: {
        products: productsValidation,
        booking: bookingValidation,
      },
      recommendation_readiness: {
        product: productRecommendationReadiness,
        booking: bookingRecommendationReadiness,
      },
      retrieval_quality: {
        readiness: ragDiagnostic.confidence.level,
        relevant_source_count: ragDiagnostic.relevantSourceCount,
        selected_chunk_count: ragDiagnostic.selectedChunks.length,
        source_type_distribution: ragDiagnostic.sourceTypeDistribution,
      },
      recent_cta_events: recentEvents,
      summary: {
        cta_shown_count: shownCount,
        cta_clicked_count: clickedCount,
        lead_count: leadCount,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to load outcome overview",
        message: String(error?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
