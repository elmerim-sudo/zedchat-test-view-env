import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, conversation } from "@/db/schema";
import { updateConversationSalesMemory } from "@/lib/conversation-sales-memory";
import { mergeSalesMemory, parseSalesMemory } from "@/lib/extract-sales-memory";
import {
  buildLeadCompletionReply,
  leadDeliveryWarningMessage,
  leadDuplicateStatusLine,
  leadSavedStatusLine,
} from "@/lib/lead-completion-reply";
import { loadChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import {
  buildLeadAnswersJsonForStorage,
  getActiveLeadQuestions,
  isLeadQuestionFlowComplete,
  leadQuestionEmailGateActive,
} from "@/lib/lead-questions";
import { persistChatLead } from "@/lib/persist-chat-lead";
import { resolveReplyLanguageFromSnippet } from "@/lib/reply-language";

function cleanInput(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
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
      return NextResponse.json(
        { error: "Invalid token payload" },
        { status: 401 }
      );
    }
  } catch {
    return NextResponse.json({ error: "Invalid token" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const conversationId = cleanInput(body?.conversation_id, 120);
    const chatbotId = cleanInput(body?.chatbot_id, 120);
    const email = cleanInput(body?.email, 160).toLowerCase();
    const name = cleanInput(body?.name, 120);
    const note = cleanInput(body?.note, 2000);
    const ctaLabel = cleanInput(body?.cta_label, 160);
    const ctaUrl = cleanInput(body?.cta_url, 500);
    const ctaType = cleanInput(body?.cta_type, 80);
    const salesOutcomeMode = cleanInput(body?.sales_outcome_mode, 80);
    const chatbotNameFromBody = cleanInput(body?.chatbot_name, 120);
    const replyLangExplicit = cleanInput(body?.reply_lang, 8).toLowerCase();

    if (!email || !isValidEmail(email)) {
      return NextResponse.json(
        { error: "Valid email is required" },
        { status: 400 }
      );
    }
    if (!conversationId || !chatbotId) {
      return NextResponse.json(
        { error: "Missing conversation or chatbot id" },
        { status: 400 }
      );
    }
    if (conversationId !== tokenSessionId || chatbotId !== tokenWidgetId) {
      return NextResponse.json(
        { error: "Session mismatch" },
        { status: 403 }
      );
    }

    const [convRow] = await db
      .select({
        id: conversation.id,
        sales_memory_json: conversation.sales_memory_json,
      })
      .from(conversation)
      .where(
        and(
          eq(conversation.id, conversationId),
          eq(conversation.chatbot_id, chatbotId)
        )
      )
      .limit(1);
    if (!convRow?.id) {
      return NextResponse.json(
        { error: "Invalid conversation/chatbot pair" },
        { status: 403 }
      );
    }

    const [cb] = await db
      .select({ id: chatBotMetadata.id })
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.id, chatbotId))
      .limit(1);
    if (!cb?.id) {
      return NextResponse.json({ error: "Chatbot not found" }, { status: 404 });
    }

    const salesConfig = await loadChatbotSalesConfig({ chatbotId });
    const prevMemory = parseSalesMemory(convRow.sales_memory_json || null);
    const activeLeadQs = getActiveLeadQuestions(salesConfig);
    const gateActive = leadQuestionEmailGateActive(salesConfig, activeLeadQs);
    if (
      gateActive &&
      !isLeadQuestionFlowComplete(activeLeadQs, prevMemory.leadQuestionAnswers)
    ) {
      return NextResponse.json(
        {
          error:
            "Finish the in-chat questions in the widget before submitting your email.",
        },
        { status: 400 }
      );
    }

    const replyLang = resolveReplyLanguageFromSnippet({
      text: `${note} ${name} ${email}`,
      explicitReplyLang: replyLangExplicit || null,
      acceptLanguageHeader: req.headers.get("accept-language"),
    });

    const leadAnswersJson = buildLeadAnswersJsonForStorage({
      activeQs: activeLeadQs,
      answers: prevMemory.leadQuestionAnswers,
    });

    const result = await persistChatLead({
      conversationId,
      chatbotId,
      email,
      name: name || null,
      note: note || null,
      ctaLabel: ctaLabel || null,
      ctaUrl: ctaUrl || null,
      ctaType: ctaType || null,
      salesOutcomeMode: salesOutcomeMode || null,
      chatbotName: chatbotNameFromBody || null,
      leadAnswersJson,
      leadMagnetSnapshot: salesConfig.leadMagnet || null,
    });

    if (!result.ok) {
      if (result.error === "Invalid conversation/chatbot pair") {
        return NextResponse.json({ error: result.error }, { status: 403 });
      }
      if (result.error === "Chatbot not found") {
        return NextResponse.json({ error: result.error }, { status: 404 });
      }
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    const nextStep = buildLeadCompletionReply({
      replyLang,
      leadFollowupMethod: salesConfig.leadFollowupMethod,
      leadFollowupCopy: salesConfig.leadFollowupCopy,
      kbGroundedNextStep: null,
      hasBookingCta:
        salesConfig.leadFollowupMethod === "booking_link" &&
        Boolean(salesConfig.callToActionUrl?.trim()),
      ctaUrl: salesConfig.callToActionUrl || null,
    });

    const merged = mergeSalesMemory(prevMemory, {
      leadCaptured: true,
      leadCaptureEmail: email,
      requestedLeadType: salesConfig.leadMagnet,
      requestedOffer: salesConfig.leadMagnet,
      nextStepPromised: nextStep,
    });
    await updateConversationSalesMemory({
      conversationId,
      memory: merged,
    });

    return NextResponse.json({
      ok: true,
      lead_id: result.leadId,
      status: "new",
      duplicate: result.duplicate,
      delivery_status: result.delivery_status,
      warning:
        result.delivery_status === "failed"
          ? leadDeliveryWarningMessage(replyLang)
          : null,
      delivery_error: result.delivery_error,
      lead_captured: true,
      reply_lang: replyLang,
      lead_status_line: result.duplicate
        ? leadDuplicateStatusLine(replyLang)
        : leadSavedStatusLine(replyLang),
    });
  } catch (error) {
    console.error("[CHAT LEAD] Save failed");
    return NextResponse.json(
      { error: "Failed to save lead" },
      { status: 500 }
    );
  }
}
