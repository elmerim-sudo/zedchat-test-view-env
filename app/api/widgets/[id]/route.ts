import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, user, widgets } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { normalizeWidgetLang } from "@/lib/widget-i18n";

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

async function ensureWidgetsLanguageColumn() {
  await db.execute(
    sql`ALTER TABLE "widgets" ADD COLUMN IF NOT EXISTS "language" text DEFAULT 'fi'`
  );
}

async function ensureWidgetRowForOwner(params: {
  widgetId: string;
  organizationId: string;
  userEmail?: string | null;
}) {
  const { widgetId, organizationId, userEmail } = params;
  if (!userEmail) return false;

  const [metadataRow] = await db
    .select({ id: chatBotMetadata.id })
    .from(chatBotMetadata)
    .where(
      and(
        eq(chatBotMetadata.id, widgetId),
        eq(chatBotMetadata.user_email, userEmail)
      )
    )
    .limit(1);

  if (!metadataRow) return false;

  try {
    await ensureWidgetsLanguageColumn();
    await db.insert(widgets).values({
      id: widgetId,
      organization_id: organizationId,
      name: "Chatbot",
      language: "fi",
    });
    return true;
  } catch {
    try {
      await db.insert(widgets).values({
        id: widgetId,
        organization_id: organizationId,
        name: "Chatbot",
      });
      return true;
    } catch {
      return false;
    }
  }
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await isAuthorized();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const organizationId = await resolveOrganizationId(user);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Missing organization_id in session/user." },
      { status: 400 }
    );
  }

  const { id: widgetId } = await params;

  let widget: { id: string; language?: string | null } | null = null;
  try {
    [widget] = await db
      .select({ id: widgets.id, language: widgets.language })
      .from(widgets)
      .where(
        and(eq(widgets.id, widgetId), eq(widgets.organization_id, organizationId))
      )
      .limit(1);
  } catch {
    const [legacyWidget] = await db
      .select({ id: widgets.id })
      .from(widgets)
      .where(
        and(eq(widgets.id, widgetId), eq(widgets.organization_id, organizationId))
      )
      .limit(1);
    widget = legacyWidget ? { id: legacyWidget.id, language: "fi" } : null;
  }

  if (!widget) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ id: widget.id, language: widget.language ?? "fi" });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await isAuthorized();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const organizationId = await resolveOrganizationId(user);
  if (!organizationId) {
    return NextResponse.json(
      { error: "Missing organization_id in session/user." },
      { status: 400 }
    );
  }

  const { id: widgetId } = await params;

  const body = await req.json().catch(() => ({}));
  const normalizedLang = normalizeWidgetLang(body?.language);
  if (!normalizedLang) {
    return NextResponse.json(
      { error: "Invalid language. Use fi, en, fr, sv, de, es or pt." },
      { status: 400 }
    );
  }

  let updated: { id: string; language?: string | null } | null = null;
  try {
    [updated] = await db
      .update(widgets)
      .set({ language: normalizedLang })
      .where(
        and(eq(widgets.id, widgetId), eq(widgets.organization_id, organizationId))
      )
      .returning({ id: widgets.id, language: widgets.language });
  } catch {
    try {
      await ensureWidgetsLanguageColumn();

      [updated] = await db
        .update(widgets)
        .set({ language: normalizedLang })
        .where(
          and(eq(widgets.id, widgetId), eq(widgets.organization_id, organizationId))
        )
        .returning({ id: widgets.id, language: widgets.language });
    } catch {
      return NextResponse.json(
        { error: "Failed to save widget language." },
        { status: 500 }
      );
    }
  }

  if (!updated) {
    const created = await ensureWidgetRowForOwner({
      widgetId,
      organizationId,
      userEmail: user.email,
    });

    if (!created) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    try {
      [updated] = await db
        .update(widgets)
        .set({ language: normalizedLang })
        .where(
          and(eq(widgets.id, widgetId), eq(widgets.organization_id, organizationId))
        )
        .returning({ id: widgets.id, language: widgets.language });
    } catch {
      return NextResponse.json(
        { error: "Failed to save widget language." },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ id: updated.id, language: updated.language });
}

