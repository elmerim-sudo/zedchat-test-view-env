import { db } from "@/db/client";
import { chatBotMetadata, widgets } from "@/db/schema";
import { hostLauncherStylesFromBrandHex } from "@/lib/widget-brand-color";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { SignJWT } from "jose";
import { z } from "zod";

const widgetSessionSchema = z.object({
  widget_id: z.string().trim().min(1).max(128),
});

function resolveAllowedOrigin(originHeader: string | null): string | null {
  const origin = String(originHeader || "").trim();
  if (!origin) return null;
  const csv = String(process.env.WIDGET_ALLOWED_ORIGINS || "").trim();
  const configured = csv
    ? csv.split(",").map((v) => v.trim()).filter(Boolean)
    : [];
  const defaults = [
    process.env.NEXT_PUBLIC_WEBSITE_URI,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NODE_ENV !== "production" ? "http://localhost:3000" : undefined,
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);
  const allow = new Set([...configured, ...defaults]);
  return allow.has(origin) ? origin : null;
}

function resolveEmbedCorsOrigin(originHeader: string | null): string {
  const allowed = resolveAllowedOrigin(originHeader);
  if (allowed) return allowed;
  const origin = String(originHeader || "").trim();
  return origin || "*";
}

export async function POST(req: Request) {
  try {
    const requestOrigin = req.headers.get("origin");
    const rawBody = await req.json().catch(() => null);
    const parsed = widgetSessionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const { widget_id } = parsed.data;

    if (!widget_id) {
      return NextResponse.json({ error: "Missing widget_id" }, { status: 400 });
    }

    // Primary: widget/chatbot id (old format)
    let [bot] = await db
      .select()
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.id, widget_id))
      .limit(1);

    // Fallback: organization shortcode in data-id
    if (!bot) {
      const [widgetRow] = await db
        .select({ id: widgets.id })
        .from(widgets)
        .where(eq(widgets.organization_id, widget_id))
        .limit(1);

      if (widgetRow?.id) {
        [bot] = await db
          .select()
          .from(chatBotMetadata)
          .where(eq(chatBotMetadata.id, widgetRow.id))
          .limit(1);
      }
    }

    if (!bot) {
      return NextResponse.json(
        { error: "Widget not found for this data-id" },
        { status: 404 }
      );
    }

    const secret = new TextEncoder().encode(process.env.JWT_SECRET!);

    const sessionId = crypto.randomUUID();

    const token = await new SignJWT({
      widgetId: bot.id,
      ownerEmail: bot.user_email,
      sessionId,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("2h")
      .sign(secret);

    const launcher = hostLauncherStylesFromBrandHex(bot.color);

    const response = NextResponse.json({
      token,
      brand_color: launcher.brandColor,
      launcher_background: launcher.launcher_background,
      launcher_box_shadow: launcher.launcher_box_shadow,
    });
    const corsOrigin = resolveEmbedCorsOrigin(requestOrigin);
    response.headers.set("Access-Control-Allow-Origin", corsOrigin);
    if (corsOrigin !== "*") {
      response.headers.set("Vary", "Origin");
    }
    return response;
  } catch (error) {
    console.error("Session Error:", error);
    return NextResponse.json(
      { error: "Something went wrong" },
      { status: 500 }
    );
  }
}

export async function OPTIONS(req: Request) {
  const requestOrigin = req.headers.get("origin");
  const corsOrigin = resolveEmbedCorsOrigin(requestOrigin);
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": corsOrigin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      ...(corsOrigin !== "*" ? { Vary: "Origin" } : {}),
    },
  });
}
