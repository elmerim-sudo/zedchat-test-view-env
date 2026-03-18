import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { db } from "@/db/client";
import { chatBotMetadata, sections, widgets } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getWidgetStrings, normalizeWidgetLang } from "@/lib/widget-i18n";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const widgetIdFromQuery = searchParams.get("widgetId");
  const langFromQuery = searchParams.get("lang");

  let widgetId: string | null = null;
  let ownerEmail: string | null = null;

  try {
    if (token) {
      const secret = new TextEncoder().encode(process.env.JWT_SECRET!);

      const { payload } = await jwtVerify(token, secret);
      widgetId = payload.widgetId as string;
      ownerEmail = payload.ownerEmail as string;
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

    // Resolve effective language.
    const [widgetRow] = await db
      .select()
      .from(widgets)
      .where(eq(widgets.id, widgetId))
      .limit(1);

    const dbLang = widgetRow?.language ?? "fi";
    const normalizedLang = normalizeWidgetLang(langFromQuery);
    const lang = normalizedLang ?? dbLang;
    const strings = getWidgetStrings(lang);

    // If called without token, only return localized strings.
    if (!token) {
      return NextResponse.json({ language: lang, strings }, { status: 200 });
    }

    const [meta] = await db
      .select()
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.id, widgetId))
      .limit(1);

    if (!meta) {
      return NextResponse.json({ error: "Bot not found" }, { status: 404 });
    }

    const userSections = await db
      .select()
      .from(sections)
      .where(eq(sections.user_email, ownerEmail!));

    return NextResponse.json(
      { language: lang, strings, metadata: meta, sections: userSections },
      { status: 200 }
    );
  } catch (error) {
    console.error("Config Fetch Error:", error);
    return NextResponse.json(
      { error: "Invalid or expired token" },
      { status: 401 }
    );
  }
}
