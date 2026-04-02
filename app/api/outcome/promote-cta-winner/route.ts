import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, chatCtaEvents } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { evaluateCtaWinner } from "@/lib/evaluate-cta-winner";
import { ensureChatCtaEventsTable } from "@/lib/cta-events";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function parseProfile(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function POST() {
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

    const [metadataRow] = await db
      .select({
        id: chatBotMetadata.id,
        sales_profile_json: chatBotMetadata.sales_profile_json,
      })
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.organization_id, organizationId))
      .limit(1);
    if (!metadataRow?.id) {
      return NextResponse.json({ error: "Chatbot metadata not found" }, { status: 404 });
    }

    const profile = parseProfile(metadataRow.sales_profile_json);
    const primaryLabel = clean(
      profile.callToActionLabel ?? profile.call_to_action_label ?? profile.ctaLabel,
      160
    );
    const secondaryLabel = clean(
      profile.callToActionSecondaryLabel ??
        profile.call_to_action_secondary_label ??
        profile.secondaryCtaLabel ??
        profile.secondary_cta_label,
      160
    );
    if (!secondaryLabel) {
      return NextResponse.json(
        { error: "Secondary CTA label missing. Nothing to promote." },
        { status: 409 }
      );
    }

    const variantExpr = sql<string>`coalesce(${chatCtaEvents.cta_variant}, 'primary')`;
    const variantRows = await db
      .select({
        cta_variant: variantExpr,
        event_type: chatCtaEvents.event_type,
        count: sql<number>`count(*)::int`,
      })
      .from(chatCtaEvents)
      .where(eq(chatCtaEvents.organization_id, organizationId))
      .groupBy(variantExpr, chatCtaEvents.event_type);
    const primaryShown =
      variantRows.find(
        (row) => String(row.cta_variant) === "primary" && String(row.event_type) === "shown"
      )?.count ?? 0;
    const primaryClicked =
      variantRows.find(
        (row) => String(row.cta_variant) === "primary" && String(row.event_type) === "clicked"
      )?.count ?? 0;
    const secondaryShown =
      variantRows.find(
        (row) => String(row.cta_variant) === "secondary" && String(row.event_type) === "shown"
      )?.count ?? 0;
    const secondaryClicked =
      variantRows.find(
        (row) => String(row.cta_variant) === "secondary" && String(row.event_type) === "clicked"
      )?.count ?? 0;

    const winner = evaluateCtaWinner({
      primary: { shown: primaryShown, clicked: primaryClicked },
      secondary: { shown: secondaryShown, clicked: secondaryClicked },
      minSamplePerVariant: 20,
    });
    if (winner.status !== "winner") {
      return NextResponse.json(
        { error: winner.reason || "Not enough data to promote winner." },
        { status: 409 }
      );
    }
    if (winner.winnerVariant !== "secondary") {
      return NextResponse.json({
        ok: true,
        promoted: false,
        message: "Primary CTA is already the winner.",
      });
    }

    profile.callToActionLabel = secondaryLabel;
    profile.callToActionSecondaryLabel = primaryLabel || "";
    const [updated] = await db
      .update(chatBotMetadata)
      .set({
        sales_profile_json: JSON.stringify(profile),
      })
      .where(
        and(
          eq(chatBotMetadata.id, metadataRow.id),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .returning({ id: chatBotMetadata.id });

    return NextResponse.json({
      ok: true,
      promoted: true,
      metadata_id: updated?.id || metadataRow.id,
      new_primary_label: secondaryLabel,
      new_secondary_label: primaryLabel || null,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to promote CTA winner",
        message: clean(error?.message || "Unknown error", 300),
      },
      { status: 500 }
    );
  }
}
