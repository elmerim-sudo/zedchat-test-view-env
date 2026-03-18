import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { widgets } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { normalizeWidgetLang } from "@/lib/widget-i18n";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await isAuthorized();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: widgetId } = await params;

  const [widget] = await db
    .select()
    .from(widgets)
    .where(
      and(eq(widgets.id, widgetId), eq(widgets.organization_id, user.organization_id!))
    )
    .limit(1);

  if (!widget) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ id: widget.id, language: widget.language ?? "fi" });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await isAuthorized();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id: widgetId } = await params;

  const body = await req.json().catch(() => ({}));
  const normalizedLang = normalizeWidgetLang(body?.language);
  if (!normalizedLang) {
    return NextResponse.json(
      { error: "Invalid language. Use fi or en." },
      { status: 400 }
    );
  }

  const [updated] = await db
    .update(widgets)
    .set({ language: normalizedLang })
    .where(
      and(eq(widgets.id, widgetId), eq(widgets.organization_id, user.organization_id!))
    )
    .returning();

  if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ id: updated.id, language: updated.language });
}

