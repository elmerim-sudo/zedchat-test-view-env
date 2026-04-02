import { NextResponse } from "next/server";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import { db } from "@/db/client";
import { chatCtaEvents, chatLeads } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { ensureChatCtaEventsTable } from "@/lib/cta-events";
import { evaluateCtaWinner } from "@/lib/evaluate-cta-winner";

type RangeKey = "7d" | "30d" | "all";

function parseRange(value: string | null): RangeKey {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "7d" || raw === "30d") return raw;
  return "all";
}

function toPercent(numerator: number, denominator: number) {
  if (!denominator || denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

function rangeWhere(range: RangeKey, columnSql: SQLWrapper) {
  if (range === "7d") {
    return sql`${columnSql}::timestamptz >= now() - interval '7 days'`;
  }
  if (range === "30d") {
    return sql`${columnSql}::timestamptz >= now() - interval '30 days'`;
  }
  return sql`true`;
}

export async function GET(req: Request) {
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

    const url = new URL(req.url);
    const range = parseRange(url.searchParams.get("range"));
    const ctaDateWhere = rangeWhere(range, chatCtaEvents.created_at);
    const leadDateWhere = rangeWhere(range, chatLeads.created_at);
    const variantExpr = sql<string>`coalesce(${chatCtaEvents.cta_variant}, 'primary')`;

    const [ctaRows, modeRows, ctaTypeRows, leadRows, labelRows, variantRows, variantLeadRows] =
      await Promise.all([
      db
        .select({
          event_type: chatCtaEvents.event_type,
          count: sql<number>`count(*)::int`,
        })
        .from(chatCtaEvents)
        .where(and(eq(chatCtaEvents.organization_id, organizationId), ctaDateWhere))
        .groupBy(chatCtaEvents.event_type),
      db
        .select({
          source_mode: chatCtaEvents.source_mode,
          event_type: chatCtaEvents.event_type,
          count: sql<number>`count(*)::int`,
        })
        .from(chatCtaEvents)
        .where(and(eq(chatCtaEvents.organization_id, organizationId), ctaDateWhere))
        .groupBy(chatCtaEvents.source_mode, chatCtaEvents.event_type),
      db
        .select({
          cta_type: chatCtaEvents.cta_type,
          event_type: chatCtaEvents.event_type,
          count: sql<number>`count(*)::int`,
        })
        .from(chatCtaEvents)
        .where(and(eq(chatCtaEvents.organization_id, organizationId), ctaDateWhere))
        .groupBy(chatCtaEvents.cta_type, chatCtaEvents.event_type),
      db
        .select({
          delivery_status: chatLeads.delivery_status,
          count: sql<number>`count(*)::int`,
        })
        .from(chatLeads)
        .where(and(eq(chatLeads.organization_id, organizationId), leadDateWhere))
        .groupBy(chatLeads.delivery_status),
      db
        .select({
          cta_label: chatCtaEvents.cta_label,
          event_type: chatCtaEvents.event_type,
          count: sql<number>`count(*)::int`,
        })
        .from(chatCtaEvents)
        .where(
          and(
            eq(chatCtaEvents.organization_id, organizationId),
            ctaDateWhere,
            sql`coalesce(${chatCtaEvents.cta_label}, '') <> ''`
          )
        )
        .groupBy(chatCtaEvents.cta_label, chatCtaEvents.event_type),
      db
        .select({
          cta_variant: variantExpr,
          event_type: chatCtaEvents.event_type,
          count: sql<number>`count(*)::int`,
        })
        .from(chatCtaEvents)
        .where(and(eq(chatCtaEvents.organization_id, organizationId), ctaDateWhere))
        .groupBy(variantExpr, chatCtaEvents.event_type),
      db
        .select({
          cta_variant: variantExpr,
          count: sql<number>`count(distinct ${chatLeads.id})::int`,
        })
        .from(chatCtaEvents)
        .innerJoin(
          chatLeads,
          and(
            eq(chatLeads.organization_id, chatCtaEvents.organization_id),
            eq(chatLeads.chatbot_id, chatCtaEvents.chatbot_id),
            eq(chatLeads.conversation_id, chatCtaEvents.conversation_id)
          )
        )
        .where(
          and(
            eq(chatCtaEvents.organization_id, organizationId),
            eq(chatCtaEvents.event_type, "clicked"),
            ctaDateWhere,
            leadDateWhere
          )
        )
        .groupBy(variantExpr),
      ]);

    const ctaShownCount =
      ctaRows.find((row) => String(row.event_type) === "shown")?.count ?? 0;
    const ctaClickedCount =
      ctaRows.find((row) => String(row.event_type) === "clicked")?.count ?? 0;

    const leadCreatedCount = leadRows.reduce((sum, row) => sum + (row.count ?? 0), 0);
    const leadSentCount =
      leadRows.find((row) => String(row.delivery_status) === "sent")?.count ?? 0;
    const leadFailedCount =
      leadRows.find((row) => String(row.delivery_status) === "failed")?.count ?? 0;

    const modeKeys = ["lead", "product", "booking"] as const;
    const byOutcomeMode = modeKeys.map((mode) => {
      const shown =
        modeRows.find(
          (row) => String(row.source_mode) === mode && String(row.event_type) === "shown"
        )?.count ?? 0;
      const clicked =
        modeRows.find(
          (row) => String(row.source_mode) === mode && String(row.event_type) === "clicked"
        )?.count ?? 0;
      return {
        mode,
        shown_count: shown,
        clicked_count: clicked,
        ctr: toPercent(clicked, shown),
      };
    });

    const ctaTypeKeys = ["lead", "product", "booking"] as const;
    const byCtaType = ctaTypeKeys.map((type) => {
      const shown =
        ctaTypeRows.find(
          (row) => String(row.cta_type) === type && String(row.event_type) === "shown"
        )?.count ?? 0;
      const clicked =
        ctaTypeRows.find(
          (row) => String(row.cta_type) === type && String(row.event_type) === "clicked"
        )?.count ?? 0;
      return {
        cta_type: type,
        shown_count: shown,
        clicked_count: clicked,
        ctr: toPercent(clicked, shown),
      };
    });

    const variantKeys = ["primary", "secondary"] as const;
    const ctaVariantBreakdown = variantKeys.map((variant) => {
      const shown =
        variantRows.find(
          (row) => String(row.cta_variant) === variant && String(row.event_type) === "shown"
        )?.count ?? 0;
      const clicked =
        variantRows.find(
          (row) => String(row.cta_variant) === variant && String(row.event_type) === "clicked"
        )?.count ?? 0;
      const leadCreated =
        variantLeadRows.find((row) => String(row.cta_variant) === variant)?.count ?? 0;
      return {
        variant,
        shown_count: shown,
        clicked_count: clicked,
        ctr: toPercent(clicked, shown),
        lead_created_count: leadCreated,
      };
    });
    const winner = evaluateCtaWinner({
      primary: {
        shown: ctaVariantBreakdown.find((row) => row.variant === "primary")?.shown_count ?? 0,
        clicked: ctaVariantBreakdown.find((row) => row.variant === "primary")?.clicked_count ?? 0,
      },
      secondary: {
        shown: ctaVariantBreakdown.find((row) => row.variant === "secondary")?.shown_count ?? 0,
        clicked:
          ctaVariantBreakdown.find((row) => row.variant === "secondary")?.clicked_count ?? 0,
      },
      minSamplePerVariant: 20,
    });

    const labelMap = new Map<string, { shown: number; clicked: number }>();
    for (const row of labelRows) {
      const label = String(row.cta_label || "").trim();
      if (!label) continue;
      const existing = labelMap.get(label) || { shown: 0, clicked: 0 };
      if (String(row.event_type) === "shown") existing.shown += row.count ?? 0;
      if (String(row.event_type) === "clicked") existing.clicked += row.count ?? 0;
      labelMap.set(label, existing);
    }
    const topCtaLabels = Array.from(labelMap.entries())
      .map(([label, counts]) => ({
        label,
        shown_count: counts.shown,
        clicked_count: counts.clicked,
        ctr: toPercent(counts.clicked, counts.shown),
      }))
      .sort((a, b) => {
        if (b.shown_count !== a.shown_count) return b.shown_count - a.shown_count;
        return b.clicked_count - a.clicked_count;
      })
      .slice(0, 5);
    const ctrCandidates = topCtaLabels.filter((row) => row.shown_count >= 3);
    const bestCtaLabel =
      ctrCandidates.length > 0
        ? [...ctrCandidates].sort((a, b) => b.ctr - a.ctr)[0]
        : null;
    const worstCtaLabel =
      ctrCandidates.length > 0
        ? [...ctrCandidates].sort((a, b) => a.ctr - b.ctr)[0]
        : null;

    return NextResponse.json({
      range,
      cta_shown_count: ctaShownCount,
      cta_clicked_count: ctaClickedCount,
      lead_created_count: leadCreatedCount,
      lead_sent_count: leadSentCount,
      lead_failed_count: leadFailedCount,
      click_through_rate: toPercent(ctaClickedCount, ctaShownCount),
      lead_conversion_rate_from_cta: toPercent(leadCreatedCount, ctaClickedCount),
      by_outcome_mode: byOutcomeMode,
      by_cta_type: byCtaType,
      cta_variant_breakdown: ctaVariantBreakdown,
      cta_variant_winner: winner,
      top_cta_labels: topCtaLabels,
      top_performing_cta_label: bestCtaLabel,
      weakest_cta_label: worstCtaLabel,
      funnel: {
        cta_shown: ctaShownCount,
        cta_clicked: ctaClickedCount,
        lead_created: leadCreatedCount,
        lead_sent: leadSentCount,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to load outcome metrics",
        message: String(error?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
