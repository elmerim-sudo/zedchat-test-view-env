import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, conversation } from "@/db/schema";
import { insertCtaEvent } from "@/lib/cta-events";
import type { SalesOutcomeMode } from "@/lib/load-chatbot-sales-config";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function isHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization");
  const token = authHeader?.split(" ")[1];
  if (!token) {
    return NextResponse.json({ error: "Missing session token" }, { status: 401 });
  }

  let tokenSessionId = "";
  let tokenWidgetId = "";
  try {
    const secret = new TextEncoder().encode(process.env.JWT_SECRET || "");
    const { payload } = await jwtVerify(token, secret);
    tokenSessionId = String(payload.sessionId || "");
    tokenWidgetId = String(payload.widgetId || "");
    if (!tokenSessionId || !tokenWidgetId) {
      return NextResponse.json({ error: "Invalid token payload" }, { status: 401 });
    }
  } catch {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const conversationId = clean(body?.conversation_id, 120);
  const chatbotId = clean(body?.chatbot_id, 120);
  const ctaType = clean(body?.cta_type, 30);
  const ctaVariant = clean(body?.cta_variant, 30);
  const ctaLabel = clean(body?.cta_label, 160);
  const ctaUrl = clean(body?.cta_url, 500);
  const sourceMode = clean(body?.source_mode, 30) as SalesOutcomeMode;

  if (!conversationId || !chatbotId || !ctaType || !ctaUrl) {
    return NextResponse.json({ error: "Missing required CTA fields" }, { status: 400 });
  }
  if (conversationId !== tokenSessionId || chatbotId !== tokenWidgetId) {
    return NextResponse.json({ error: "Session mismatch" }, { status: 403 });
  }
  if (!["lead", "product", "booking"].includes(ctaType)) {
    return NextResponse.json({ error: "Invalid cta_type" }, { status: 400 });
  }
  if (ctaVariant && !["primary", "secondary"].includes(ctaVariant)) {
    return NextResponse.json({ error: "Invalid cta_variant" }, { status: 400 });
  }
  if (!isHttpUrl(ctaUrl)) {
    return NextResponse.json({ error: "Invalid cta_url" }, { status: 400 });
  }
  const safeSourceMode: SalesOutcomeMode = ["lead", "product", "booking", "none"].includes(
    sourceMode
  )
    ? sourceMode
    : "none";

  const [validConversation] = await db
    .select({
      id: conversation.id,
    })
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.chatbot_id, chatbotId)))
    .limit(1);
  if (!validConversation?.id) {
    return NextResponse.json({ error: "Invalid conversation/chatbot pair" }, { status: 403 });
  }

  const [chatbot] = await db
    .select({
      organization_id: chatBotMetadata.organization_id,
    })
    .from(chatBotMetadata)
    .where(eq(chatBotMetadata.id, chatbotId))
    .limit(1);
  if (!chatbot?.organization_id) {
    return NextResponse.json({ error: "Chatbot not found" }, { status: 404 });
  }

  try {
    await insertCtaEvent({
      organizationId: chatbot.organization_id,
      chatbotId,
      conversationId,
      ctaType: ctaType as "lead" | "product" | "booking",
      ctaVariant: (ctaVariant || "primary") as "primary" | "secondary",
      ctaLabel,
      ctaUrl,
      sourceMode: safeSourceMode,
      eventType: "clicked",
    });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Failed to track CTA click" }, { status: 500 });
  }
}
