import { db } from "@/db/client";
import { chatBotMetadata } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import {
  ensureSalesOutcomeColumns,
  mergeSalesProfilePatch,
  parseSalesProfile,
} from "@/lib/load-chatbot-sales-config";
import { normalizeLeadQuestionsPayload } from "@/lib/lead-questions";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import {
  normalizeBoolean,
  sanitizeBrandingText,
  sanitizeBrandingUrl,
} from "@/lib/widget-branding";
import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function PUT(req: Request) {
  try {
    const user = await isAuthorized();
    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId =
      orgCtx?.activeOrganizationId || (user.organization_id as string | undefined);
    if (!organizationId) {
      return NextResponse.json(
        { error: "Missing active organization" },
        { status: 400 }
      );
    }

    await db.execute(sql`
      ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "organization_id" text;
    `);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const { color, welcome_message } = body;

    await db.execute(sql`
      ALTER TABLE "chatBotMetadata"
      ADD COLUMN IF NOT EXISTS "branding_enabled" boolean DEFAULT true NOT NULL;
    `);
    await db.execute(sql`
      ALTER TABLE "chatBotMetadata"
      ADD COLUMN IF NOT EXISTS "branding_text" text DEFAULT 'Powered by ZedChat' NOT NULL;
    `);
    await db.execute(sql`
      ALTER TABLE "chatBotMetadata"
      ADD COLUMN IF NOT EXISTS "branding_url" text DEFAULT 'https://zedchat.net' NOT NULL;
    `);
    await db.execute(sql`
      ALTER TABLE "chatBotMetadata"
      ADD COLUMN IF NOT EXISTS "branding_open_in_new_tab" boolean DEFAULT true NOT NULL;
    `);
    await db.execute(sql`
      ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "bot_avatar_url" text;
    `);
    await db.execute(sql`
      ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "bot_avatar_path" text;
    `);
    await ensureSalesOutcomeColumns();

    if (!color || !welcome_message) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    const branding_enabled = normalizeBoolean(body?.branding_enabled, true);
    const branding_text = sanitizeBrandingText(body?.branding_text);
    const branding_url = sanitizeBrandingUrl(body?.branding_url);
    const branding_open_in_new_tab = normalizeBoolean(
      body?.branding_open_in_new_tab,
      true
    );
    const sales_outcome_enabled = normalizeBoolean(
      body?.sales_outcome_enabled,
      false
    );
    const rawMode = String(body?.sales_outcome_mode || "none").trim().toLowerCase();
    const sales_outcome_mode =
      rawMode === "lead" || rawMode === "booking" ? rawMode : "none";
    const [existingMeta] = await db
      .select({ sales_profile_json: chatBotMetadata.sales_profile_json })
      .from(chatBotMetadata)
      .where(
        and(
          eq(chatBotMetadata.user_email, user.email!),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .limit(1);

    const salesProfilePatch: Record<string, string> = {};
    const bodyRecord = body as Record<string, unknown>;
    const addProfileFieldIfPresent = (bodyKey: string, profileKey: string) => {
      if (Object.prototype.hasOwnProperty.call(bodyRecord, bodyKey)) {
        salesProfilePatch[profileKey] = String(bodyRecord[bodyKey] ?? "").trim();
      }
    };
    addProfileFieldIfPresent("lead_destination_email", "leadDestinationEmail");
    addProfileFieldIfPresent("lead_magnet", "leadMagnet");
    addProfileFieldIfPresent("target_audience", "targetAudience");
    addProfileFieldIfPresent("main_outcome", "mainOutcome");
    addProfileFieldIfPresent("cta_label", "callToActionLabel");
    addProfileFieldIfPresent("cta_url", "callToActionUrl");

    let sales_profile_json = mergeSalesProfilePatch(
      existingMeta?.sales_profile_json ?? null,
      salesProfilePatch
    );
    const profileObj = parseSalesProfile(sales_profile_json);
    if (Object.prototype.hasOwnProperty.call(bodyRecord, "lead_questions_enabled")) {
      profileObj.leadQuestionsEnabled = Boolean(bodyRecord.lead_questions_enabled);
    }
    if (Object.prototype.hasOwnProperty.call(bodyRecord, "lead_questions")) {
      profileObj.leadQuestions = normalizeLeadQuestionsPayload(bodyRecord.lead_questions);
    }
    sales_profile_json =
      Object.keys(profileObj).length > 0 ? JSON.stringify(profileObj) : null;

    if (process.env.NODE_ENV !== "production") {
      console.info("[CHATBOT BRANDING SAVE]", {
        userEmail: user.email,
        branding_enabled,
        branding_text,
        branding_url,
        branding_open_in_new_tab,
      });
    }

    const [updatedMetadata] = await db
      .update(chatBotMetadata)
      .set({
        color,
        welcome_message,
        branding_enabled,
        branding_text,
        branding_url,
        branding_open_in_new_tab,
        sales_outcome_enabled,
        sales_outcome_mode,
        sales_profile_json,
      })
      .where(
        and(
          eq(chatBotMetadata.user_email, user.email!),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .returning();

    if (process.env.NODE_ENV !== "production") {
      console.info("[CHATBOT BRANDING SAVE RESULT]", {
        userEmail: user.email,
        id: updatedMetadata?.id || null,
        branding_enabled: updatedMetadata?.branding_enabled,
        branding_text: updatedMetadata?.branding_text,
        branding_url: updatedMetadata?.branding_url,
        branding_open_in_new_tab: updatedMetadata?.branding_open_in_new_tab,
      });
    }

    return NextResponse.json(updatedMetadata, { status: 200 });
  } catch (error) {
    console.error("Failed to update chatbot metadata:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
