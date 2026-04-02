import { db } from "@/db/client";
import { chatBotMetadata, user, widgets } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { ensureSalesOutcomeColumns } from "@/lib/load-chatbot-sales-config";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { normalizeBrandingFields } from "@/lib/widget-branding";
import { and, eq, sql } from "drizzle-orm";
import { NextResponse } from "next/server";

async function resolveOrganizationId(currentUser: any) {
  if (currentUser?.organization_id) return currentUser.organization_id as string;
  if (!currentUser?.email) return null;

  const [dbUser] = await db
    .select({ organization_id: user.organization_id })
    .from(user)
    .where(eq(user.email, currentUser.email))
    .limit(1);

  return dbUser?.organization_id ?? null;
}

async function ensureMetadataCompatibilityColumns() {
  // White-label branding columns may be missing in older DBs.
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

  // Widget language column may be missing in older DBs.
  await db.execute(sql`
    ALTER TABLE "widgets" ADD COLUMN IF NOT EXISTS "language" text DEFAULT 'fi';
  `);
}

export async function GET() {
  try {
    await ensureMetadataCompatibilityColumns();

    const sessionUser = await isAuthorized();
    if (!sessionUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId = orgCtx?.activeOrganizationId || (await resolveOrganizationId(sessionUser));
    if (!organizationId) {
      return NextResponse.json(
        { error: "Missing organization_id in session/user." },
        { status: 400 }
      );
    }

    const [existingMetadata] = await db
      .select({
        id: chatBotMetadata.id,
        user_email: chatBotMetadata.user_email,
        color: chatBotMetadata.color,
        welcome_message: chatBotMetadata.welcome_message,
        created_at: chatBotMetadata.created_at,
        branding_enabled: chatBotMetadata.branding_enabled,
        branding_text: chatBotMetadata.branding_text,
        branding_url: chatBotMetadata.branding_url,
        branding_open_in_new_tab: chatBotMetadata.branding_open_in_new_tab,
        bot_avatar_url: chatBotMetadata.bot_avatar_url,
        bot_avatar_path: chatBotMetadata.bot_avatar_path,
        sales_outcome_enabled: chatBotMetadata.sales_outcome_enabled,
        sales_outcome_mode: chatBotMetadata.sales_outcome_mode,
        sales_profile_json: chatBotMetadata.sales_profile_json,
      })
      .from(chatBotMetadata)
      .where(
        and(
          eq(chatBotMetadata.organization_id, organizationId),
          eq(chatBotMetadata.user_email, sessionUser.email)
        )
      );

    if (!existingMetadata) {
      const [newMetadata] = await db
        .insert(chatBotMetadata)
        .values({
          user_email: sessionUser.email!,
          organization_id: organizationId,
        })
        .returning({
          id: chatBotMetadata.id,
          user_email: chatBotMetadata.user_email,
          color: chatBotMetadata.color,
          welcome_message: chatBotMetadata.welcome_message,
          created_at: chatBotMetadata.created_at,
          branding_enabled: chatBotMetadata.branding_enabled,
          branding_text: chatBotMetadata.branding_text,
          branding_url: chatBotMetadata.branding_url,
          branding_open_in_new_tab: chatBotMetadata.branding_open_in_new_tab,
          bot_avatar_url: chatBotMetadata.bot_avatar_url,
          bot_avatar_path: chatBotMetadata.bot_avatar_path,
          sales_outcome_enabled: chatBotMetadata.sales_outcome_enabled,
          sales_outcome_mode: chatBotMetadata.sales_outcome_mode,
          sales_profile_json: chatBotMetadata.sales_profile_json,
        });

      // Ensure a matching widgets row exists so embed config can localize.
      try {
        await db.insert(widgets).values({
          id: newMetadata.id,
          organization_id: organizationId,
          name: "Chatbot",
          language: "fi",
        });
      } catch (err) {
        // If migration hasn't been applied yet, the column may not exist.
        await db.insert(widgets).values({
          id: newMetadata.id,
          organization_id: organizationId,
          name: "Chatbot",
        });
      }

      return NextResponse.json(
        {
          ...newMetadata,
          ...normalizeBrandingFields(newMetadata),
          language: "fi",
          organization_id: organizationId,
        },
        { status: 200 }
      );
    }

    // Backfill widgets row and read language if available.
    let widgetRow: { id: string; language?: string | null } | null = null;
    try {
      [widgetRow] = await db
        .select({ id: widgets.id, language: widgets.language })
        .from(widgets)
        .where(eq(widgets.id, existingMetadata.id))
        .limit(1);
    } catch {
      // Old DB schema may not have widgets.language yet. Query row without that column.
      const [legacyWidgetRow] = await db
        .select({ id: widgets.id })
        .from(widgets)
        .where(eq(widgets.id, existingMetadata.id))
        .limit(1);
      widgetRow = legacyWidgetRow ? { id: legacyWidgetRow.id, language: "fi" } : null;
    }

    if (!widgetRow) {
      try {
        await db.insert(widgets).values({
          id: existingMetadata.id,
          organization_id: organizationId,
          name: "Chatbot",
          language: "fi",
        });
      } catch (err) {
        try {
          await db.insert(widgets).values({
            id: existingMetadata.id,
            organization_id: organizationId,
            name: "Chatbot",
          });
        } catch {
          // If the row already exists, continue and use fallback language.
        }
      }
    }

    if (process.env.NODE_ENV !== "production") {
      console.info("[CHATBOT METADATA FETCH RESULT]", {
        userEmail: sessionUser.email,
        organizationId,
        metadataId: existingMetadata.id,
        branding_enabled: existingMetadata.branding_enabled,
        branding_text: existingMetadata.branding_text,
        branding_url: existingMetadata.branding_url,
        branding_open_in_new_tab: existingMetadata.branding_open_in_new_tab,
        bot_avatar_url: existingMetadata.bot_avatar_url,
        bot_avatar_path: existingMetadata.bot_avatar_path,
        sales_outcome_enabled: existingMetadata.sales_outcome_enabled,
        sales_outcome_mode: existingMetadata.sales_outcome_mode,
        sales_profile_json: existingMetadata.sales_profile_json,
        language: widgetRow?.language ?? "fi",
      });
    }

    return NextResponse.json(
      {
        ...existingMetadata,
        ...normalizeBrandingFields(existingMetadata),
        language: widgetRow?.language ?? "fi",
        organization_id: organizationId,
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("[API /api/chatbot/metadata/fetch] failed", {
      message: error?.message || "Unknown error",
      code: error?.code || null,
      causeMessage: error?.cause?.message || null,
    });
    return NextResponse.json(
      {
        error: "Internal Server Error",
        message: error?.message || "Unknown error",
        code: error?.code || null,
      },
      { status: 500 }
    );
  }
}
