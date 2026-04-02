import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, chatLeads, conversation, metadata } from "@/db/schema";
import { logLeadDeliveryEvent } from "@/lib/lead-delivery-audit";
import {
  classifyDeliveryFailure,
  computeNextRetryAt,
  shouldRetryLead,
} from "@/lib/lead-retry-policy";
import type { LeadEmailScheduling, LeadEmailTranscriptLine } from "@/lib/build-chat-lead-email";
import { loadChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import { resolveLeadRecipientEmail } from "@/lib/resolve-lead-recipient";
import { sendLeadEmail } from "@/lib/send-lead-email";

function cleanInput(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

export async function ensureChatLeadsCompatibilityColumns() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "chat_leads" (
      "id" text PRIMARY KEY DEFAULT gen_random_uuid(),
      "organization_id" text,
      "chatbot_id" text NOT NULL,
      "conversation_id" text NOT NULL,
      "email" text NOT NULL,
      "name" text,
      "note" text,
      "status" text NOT NULL DEFAULT 'new',
      "delivery_status" text NOT NULL DEFAULT 'pending',
      "retry_count" integer NOT NULL DEFAULT 0,
      "max_retry_count" integer NOT NULL DEFAULT 3,
      "last_retry_at" text,
      "next_retry_at" text,
      "last_delivery_attempt_at" text,
      "delivered_at" text,
      "delivery_error" text,
      "created_at" text DEFAULT now()
    );
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "delivery_status" text NOT NULL DEFAULT 'pending';
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "retry_count" integer NOT NULL DEFAULT 0;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "max_retry_count" integer NOT NULL DEFAULT 3;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "last_retry_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "next_retry_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "last_delivery_attempt_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "delivered_at" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "delivery_error" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "lead_answers_json" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chat_leads"
    ADD COLUMN IF NOT EXISTS "lead_email_context_json" text;
  `);
}

export type PersistChatLeadResult =
  | {
      ok: true;
      leadId: string;
      duplicate: boolean;
      delivery_status: "sent" | "failed";
      delivery_error: string | null;
    }
  | { ok: false; error: string };

/**
 * Saves a lead and attempts email delivery. Used by /api/chat/lead and server-side chat capture.
 */
export async function persistChatLead(params: {
  conversationId: string;
  chatbotId: string;
  email: string;
  name?: string | null;
  note?: string | null;
  ctaLabel?: string | null;
  ctaUrl?: string | null;
  ctaType?: string | null;
  salesOutcomeMode?: string | null;
  chatbotName?: string | null;
  leadAnswersJson?: string | null;
  leadMagnetSnapshot?: string | null;
  /** USER/ASSISTANT lines for notification email (widget). */
  emailTranscript?: LeadEmailTranscriptLine[] | null;
  emailScheduling?: LeadEmailScheduling | null;
}): Promise<PersistChatLeadResult> {
  await ensureChatLeadsCompatibilityColumns();

  const conversationId = cleanInput(params.conversationId, 120);
  const chatbotId = cleanInput(params.chatbotId, 120);
  const email = cleanInput(params.email, 160).toLowerCase();
  const name = cleanInput(params.name, 120);
  const note = cleanInput(params.note, 2000);
  const ctaLabel = cleanInput(params.ctaLabel, 160);
  const ctaUrl = cleanInput(params.ctaUrl, 500);
  const ctaType = cleanInput(params.ctaType, 80);
  const salesOutcomeMode = cleanInput(params.salesOutcomeMode, 80);
  const chatbotNameFromBody = cleanInput(params.chatbotName, 120);
  const leadAnswersJsonRaw = params.leadAnswersJson
    ? String(params.leadAnswersJson).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim().slice(0, 12000)
    : "";
  const leadMagnetSnap = cleanInput(params.leadMagnetSnapshot, 500);
  const leadEmailContextJson = leadMagnetSnap
    ? JSON.stringify({ leadMagnet: leadMagnetSnap })
    : null;

  const [validConversation] = await db
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.chatbot_id, chatbotId)))
    .limit(1);
  if (!validConversation) {
    return { ok: false, error: "Invalid conversation/chatbot pair" };
  }

  const [existingLead] = await db
    .select({ id: chatLeads.id })
    .from(chatLeads)
    .where(and(eq(chatLeads.conversation_id, conversationId), eq(chatLeads.email, email)))
    .limit(1);
  if (existingLead?.id) {
    return {
      ok: true,
      leadId: existingLead.id,
      duplicate: true,
      delivery_status: "sent",
      delivery_error: null,
    };
  }

  const [chatbotContext] = await db
    .select({
      id: chatBotMetadata.id,
      organization_id: chatBotMetadata.organization_id,
      owner_email: chatBotMetadata.user_email,
      workspace_name: metadata.business_name,
    })
    .from(chatBotMetadata)
    .leftJoin(metadata, eq(metadata.organization_id, chatBotMetadata.organization_id))
    .where(eq(chatBotMetadata.id, chatbotId))
    .limit(1);
  if (!chatbotContext?.id || !chatbotContext.organization_id || !chatbotContext.owner_email) {
    return { ok: false, error: "Chatbot not found" };
  }

  const salesConfig = await loadChatbotSalesConfig({ chatbotId });
  const recipientResolution = resolveLeadRecipientEmail({
    leadDestinationFromSalesProfile: salesConfig.leadDestinationEmail,
    accountOwnerEmail: chatbotContext.owner_email,
  });

  const [inserted] = await db
    .insert(chatLeads)
    .values({
      organization_id: chatbotContext.organization_id,
      chatbot_id: chatbotId,
      conversation_id: conversationId,
      email,
      name: name || null,
      note: note || null,
      status: "new",
      delivery_status: "pending",
      retry_count: 0,
      max_retry_count: 3,
      lead_answers_json: leadAnswersJsonRaw || null,
      lead_email_context_json: leadEmailContextJson,
    })
    .returning({
      id: chatLeads.id,
      status: chatLeads.status,
      delivery_status: chatLeads.delivery_status,
      retry_count: chatLeads.retry_count,
      max_retry_count: chatLeads.max_retry_count,
      created_at: chatLeads.created_at,
    });
  if (!inserted?.id) {
    return { ok: false, error: "Failed to persist lead" };
  }

  await logLeadDeliveryEvent({
    leadId: inserted.id,
    organizationId: chatbotContext.organization_id,
    chatbotId,
    eventType: "queued",
    message: "Lead saved and queued for immediate send",
  });
  await logLeadDeliveryEvent({
    leadId: inserted.id,
    organizationId: chatbotContext.organization_id,
    chatbotId,
    eventType: "send_attempt",
    message: "Initial delivery attempt started",
  });
  await db
    .update(chatLeads)
    .set({
      last_delivery_attempt_at: new Date().toISOString(),
    })
    .where(eq(chatLeads.id, inserted.id));

  let deliveryStatus: "sent" | "failed" = "sent";
  let deliveryError: string | null = null;
  try {
    await sendLeadEmail({
      lead: {
        id: inserted?.id || "",
        chatbot_id: chatbotId,
        conversation_id: conversationId,
        name: name || null,
        email,
        note: note || null,
        created_at: inserted?.created_at || null,
        lead_answers_json: leadAnswersJsonRaw || null,
        lead_email_context_json: leadEmailContextJson,
      },
      chatbot: {
        id: chatbotContext.id,
        organization_id: chatbotContext.organization_id,
        workspace_name: chatbotContext.workspace_name || null,
        chatbot_name: chatbotNameFromBody || "Chatbot",
        owner_email: chatbotContext.owner_email,
      },
      recipient_email: recipientResolution.recipient,
      recipient_resolution: {
        sales_profile_lead_destination_email: recipientResolution.salesProfileLeadDestination,
        raw_sales_profile_value: recipientResolution.rawSalesProfileValue,
        fallback_recipient: recipientResolution.fallbackRecipient,
        source: recipientResolution.source,
      },
      outcome: {
        cta_label: ctaLabel || null,
        cta_url: ctaUrl || null,
        cta_type: ctaType || null,
        sales_outcome_mode: salesOutcomeMode || null,
        lead_magnet: leadMagnetSnap || null,
      },
      notification: {
        transcript: params.emailTranscript?.length ? params.emailTranscript : [],
        scheduling: params.emailScheduling || undefined,
      },
    });
    await db
      .update(chatLeads)
      .set({
        delivery_status: "sent",
        delivered_at: new Date().toISOString(),
        delivery_error: null,
        next_retry_at: null,
      })
      .where(eq(chatLeads.id, inserted.id));
    await logLeadDeliveryEvent({
      leadId: inserted.id,
      organizationId: chatbotContext.organization_id,
      chatbotId,
      eventType: "sent",
      message: "Lead email delivered successfully",
    });
  } catch (error: any) {
    deliveryStatus = "failed";
    const classified = classifyDeliveryFailure(error);
    deliveryError = cleanInput(classified.detail || "Email dispatch failed", 500);
    const currentRetryCount = Number(inserted.retry_count || 0);
    const maxRetryCount = Number(inserted.max_retry_count || 3);
    const retryAllowed = shouldRetryLead({
      retryCount: currentRetryCount,
      maxRetryCount,
      failureKind: classified.kind,
    });
    const nextRetryAt = retryAllowed ? computeNextRetryAt(currentRetryCount) : null;
    await db
      .update(chatLeads)
      .set({
        delivery_status: "failed",
        delivery_error: deliveryError,
        next_retry_at: nextRetryAt,
      })
      .where(eq(chatLeads.id, inserted.id));
    await logLeadDeliveryEvent({
      leadId: inserted.id,
      organizationId: chatbotContext.organization_id,
      chatbotId,
      eventType: "failed",
      message: "Lead delivery failed",
      errorCode: classified.code,
      errorDetail: deliveryError,
    });
    await logLeadDeliveryEvent({
      leadId: inserted.id,
      organizationId: chatbotContext.organization_id,
      chatbotId,
      eventType: retryAllowed ? "retry_scheduled" : "retry_skipped",
      message: retryAllowed
        ? `Retry scheduled for ${nextRetryAt}`
        : "Retry skipped due to permanent failure or retry limit",
    });
  }

  return {
    ok: true,
    leadId: inserted.id,
    duplicate: false,
    delivery_status: deliveryStatus,
    delivery_error: deliveryError,
  };
}

/** Updates stored lead row(s) for this conversation when visitor corrects email after capture. */
export async function updateChatLeadEmailForConversation(params: {
  conversationId: string;
  chatbotId: string;
  newEmail: string;
}): Promise<{ ok: boolean }> {
  await ensureChatLeadsCompatibilityColumns();
  const conversationId = cleanInput(params.conversationId, 120);
  const chatbotId = cleanInput(params.chatbotId, 120);
  const email = cleanInput(params.newEmail, 160).toLowerCase();
  if (!email.includes("@")) return { ok: false };
  try {
    await db
      .update(chatLeads)
      .set({ email })
      .where(
        and(eq(chatLeads.conversation_id, conversationId), eq(chatLeads.chatbot_id, chatbotId))
      );
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
