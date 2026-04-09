import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { db } from "@/db/client";
import { chatBotMetadata, sections, widgets } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getWidgetStrings, normalizeWidgetLang } from "@/lib/widget-i18n";
import { normalizeBrandingFields } from "@/lib/widget-branding";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const widgetIdFromQuery = searchParams.get("widgetId");
  const langFromQuery = searchParams.get("lang");

  let widgetId: string | null = null;

  try {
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

    if (token) {
      const secret = new TextEncoder().encode(process.env.JWT_SECRET!);

      const { payload } = await jwtVerify(token, secret);
      widgetId = payload.widgetId as string;
    } else if (widgetIdFromQuery) {
      // Public/localization test path: allow lang+widgetId without auth.
      widgetId = widgetIdFromQuery;
    }

    if (!widgetId) {
      return NextResponse.json(
        { error: "Missing token or widgetId" },
        { status: 400 }
      );
    }

    const [widgetRow] = await db
      .select({
        id: widgets.id,
        organization_id: widgets.organization_id,
        language: widgets.language,
        name: widgets.name,
      })
      .from(widgets)
      .where(eq(widgets.id, widgetId))
      .limit(1);

    if (!widgetRow) {
      return NextResponse.json({ error: "Widget not found" }, { status: 404 });
    }

    const resolvedOrganizationId = widgetRow.organization_id;

    // Resolve effective language.
    // If the DB migration hasn't been applied yet (column missing), fall back to Finnish.
    const dbLangRaw = widgetRow.language ?? null;

    const dbLang = normalizeWidgetLang(dbLangRaw ?? "fi") ?? "fi";
    const normalizedLang = normalizeWidgetLang(langFromQuery);
    const lang = normalizedLang ?? dbLang;
    const strings = getWidgetStrings(lang);

    const [meta] = await db
      .select()
      .from(chatBotMetadata)
      .where(
        and(
          eq(chatBotMetadata.id, widgetId),
          eq(chatBotMetadata.organization_id, resolvedOrganizationId)
        )
      )
      .limit(1);

    if (!meta) {
      return NextResponse.json({ error: "Bot not found" }, { status: 404 });
    }

    const normalizedMeta = {
      ...meta,
      ...normalizeBrandingFields(meta),
    };

    if (process.env.NODE_ENV !== "production") {
      console.info("[WIDGET CONFIG BRANDING]", {
        widgetId,
        language: lang,
        branding_enabled: normalizedMeta.branding_enabled,
        branding_text: normalizedMeta.branding_text,
        branding_url: normalizedMeta.branding_url,
        branding_open_in_new_tab: normalizedMeta.branding_open_in_new_tab,
        bot_avatar_url: normalizedMeta.bot_avatar_url || null,
        bot_avatar_path: normalizedMeta.bot_avatar_path || null,
      });
    }

    const scopedSections = await db
      .select()
      .from(sections)
      .where(eq(sections.organization_id, resolvedOrganizationId));

    if (process.env.NODE_ENV !== "production") {
      console.info("[WIDGET SCOPE RESOLVE]", {
        widgetId,
        resolved_widget_record: {
          id: widgetRow.id,
          name: widgetRow.name ?? null,
          organization_id: widgetRow.organization_id,
          language: widgetRow.language ?? null,
        },
        resolved_organization_id: resolvedOrganizationId,
        topic_query_scope: { organization_id: resolvedOrganizationId },
        returned_topics: scopedSections.map((section) => ({
          id: section.id,
          name: section.name,
        })),
      });
    }

    const res = NextResponse.json(
      { language: lang, strings, metadata: normalizedMeta, sections: scopedSections },
      { status: 200 }
    );
    const buildId =
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.VERCEL_DEPLOYMENT_ID ||
      process.env.NODE_ENV ||
      "local";
    res.headers.set("X-ZedChat-Build", String(buildId).slice(0, 12));
    return res;
  } catch (error) {
    console.error("Config Fetch Error:", error);
    return NextResponse.json(
      { error: "Invalid or expired token" },
      { status: 401 }
    );
  }
}
