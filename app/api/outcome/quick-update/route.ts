import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { mergeSalesProfilePatch } from "@/lib/load-chatbot-sales-config";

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

export async function PUT(req: Request) {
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

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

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

    const patch: Record<string, string> = {};
    if (Object.prototype.hasOwnProperty.call(body, "cta_label")) {
      patch.callToActionLabel = clean(body.cta_label, 160);
    }
    if (Object.prototype.hasOwnProperty.call(body, "cta_secondary_label")) {
      patch.callToActionSecondaryLabel = clean(body.cta_secondary_label, 160);
    }
    if (Object.prototype.hasOwnProperty.call(body, "lead_magnet")) {
      patch.leadMagnet = clean(body.lead_magnet, 300);
    }
    if (Object.prototype.hasOwnProperty.call(body, "main_outcome")) {
      patch.mainOutcome = clean(body.main_outcome, 300);
    }
    if (Object.prototype.hasOwnProperty.call(body, "lead_destination_email")) {
      patch.leadDestinationEmail = clean(body.lead_destination_email, 320);
    }
    if (Object.prototype.hasOwnProperty.call(body, "target_audience")) {
      patch.targetAudience = clean(body.target_audience, 500);
    }
    if (Object.prototype.hasOwnProperty.call(body, "cta_url")) {
      patch.callToActionUrl = clean(body.cta_url, 2000);
    }

    const sales_profile_json = mergeSalesProfilePatch(
      metadataRow.sales_profile_json,
      patch
    );

    const [updated] = await db
      .update(chatBotMetadata)
      .set({
        sales_profile_json,
      })
      .where(
        and(
          eq(chatBotMetadata.id, metadataRow.id),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .returning({
        id: chatBotMetadata.id,
        sales_profile_json: chatBotMetadata.sales_profile_json,
      });

    const readBack = parseProfile(updated?.sales_profile_json ?? metadataRow.sales_profile_json);

    return NextResponse.json({
      ok: true,
      id: updated?.id || metadataRow.id,
      cta_label: clean(readBack.callToActionLabel, 160) || null,
      cta_secondary_label: clean(readBack.callToActionSecondaryLabel, 160) || null,
      lead_magnet: clean(readBack.leadMagnet, 300) || null,
      main_outcome: clean(readBack.mainOutcome, 300) || null,
      lead_destination_email: clean(readBack.leadDestinationEmail ?? readBack.lead_destination_email, 320) || null,
      target_audience: clean(readBack.targetAudience ?? readBack.target_audience, 500) || null,
      cta_url: clean(readBack.callToActionUrl ?? readBack.call_to_action_url, 2000) || null,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to update outcome quick fields",
        message: String(error?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
