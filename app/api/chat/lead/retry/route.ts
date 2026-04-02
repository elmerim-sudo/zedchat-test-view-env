import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { chatBotMetadata, chatLeads, metadata } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { loadChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import { resolveLeadRecipientEmail } from "@/lib/resolve-lead-recipient";
import { sendLeadEmail } from "@/lib/send-lead-email";
import {
  classifyDeliveryFailure,
  computeNextRetryAt,
  shouldRetryLead,
} from "@/lib/lead-retry-policy";
import { logLeadDeliveryEvent } from "@/lib/lead-delivery-audit";
import { ensureLeadDeliveryCompatibilityColumns } from "@/lib/lead-delivery-compat";

function cleanText(value: unknown, maxLength: number) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export async function POST(req: Request) {
  try {
    await ensureLeadDeliveryCompatibilityColumns();
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId = orgCtx?.activeOrganizationId || null;
    if (!organizationId) {
      return NextResponse.json({ error: "Missing active workspace" }, { status: 400 });
    }
    const canManage = await hasSmtpAdminAccess(sessionUser.email, organizationId);
    if (!canManage) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const leadId = cleanText(body?.lead_id, 120);
    if (!leadId) {
      return NextResponse.json({ error: "lead_id is required" }, { status: 400 });
    }

    const [lead] = await db
      .select({
        id: chatLeads.id,
        chatbot_id: chatLeads.chatbot_id,
        conversation_id: chatLeads.conversation_id,
        email: chatLeads.email,
        name: chatLeads.name,
        note: chatLeads.note,
        created_at: chatLeads.created_at,
        lead_answers_json: chatLeads.lead_answers_json,
        lead_email_context_json: chatLeads.lead_email_context_json,
        delivery_status: chatLeads.delivery_status,
        retry_count: chatLeads.retry_count,
        max_retry_count: chatLeads.max_retry_count,
        organization_id: chatBotMetadata.organization_id,
        owner_email: chatBotMetadata.user_email,
        workspace_name: metadata.business_name,
      })
      .from(chatLeads)
      .innerJoin(chatBotMetadata, eq(chatBotMetadata.id, chatLeads.chatbot_id))
      .leftJoin(metadata, eq(metadata.organization_id, chatBotMetadata.organization_id))
      .where(
        and(eq(chatLeads.id, leadId), eq(chatLeads.organization_id, organizationId))
      )
      .limit(1);

    if (!lead?.id) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    if (lead.delivery_status !== "failed") {
      return NextResponse.json(
        { error: "Only failed leads can be retried" },
        { status: 409 }
      );
    }

    try {
      const nowIso = new Date().toISOString();
      const nextRetryCount = Number(lead.retry_count || 0) + 1;
      await db
        .update(chatLeads)
        .set({
          retry_count: nextRetryCount,
          last_retry_at: nowIso,
          last_delivery_attempt_at: nowIso,
        })
        .where(eq(chatLeads.id, lead.id));
      await logLeadDeliveryEvent({
        leadId: lead.id,
        organizationId,
        chatbotId: lead.chatbot_id,
        eventType: "send_attempt",
        message: "Manual retry attempt started",
      });

      const salesConfig = await loadChatbotSalesConfig({ chatbotId: lead.chatbot_id });
      const recipientResolution = resolveLeadRecipientEmail({
        leadDestinationFromSalesProfile: salesConfig.leadDestinationEmail,
        accountOwnerEmail: lead.owner_email,
      });
      await sendLeadEmail({
        lead: {
          id: lead.id,
          chatbot_id: lead.chatbot_id,
          conversation_id: lead.conversation_id,
          email: lead.email,
          name: lead.name,
          note: lead.note,
          created_at: lead.created_at,
          lead_answers_json: lead.lead_answers_json,
          lead_email_context_json: lead.lead_email_context_json,
        },
        chatbot: {
          id: lead.chatbot_id,
          organization_id: lead.organization_id || organizationId,
          workspace_name: lead.workspace_name,
          chatbot_name: "Chatbot",
          owner_email: lead.owner_email,
        },
        recipient_email: recipientResolution.recipient,
        recipient_resolution: {
          sales_profile_lead_destination_email: recipientResolution.salesProfileLeadDestination,
          raw_sales_profile_value: recipientResolution.rawSalesProfileValue,
          fallback_recipient: recipientResolution.fallbackRecipient,
          source: recipientResolution.source,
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
        .where(eq(chatLeads.id, lead.id));
      await logLeadDeliveryEvent({
        leadId: lead.id,
        organizationId,
        chatbotId: lead.chatbot_id,
        eventType: "sent",
        message: "Lead delivered by manual retry",
      });

      return NextResponse.json({
        ok: true,
        lead_id: lead.id,
        delivery_status: "sent",
      });
    } catch (error: any) {
      const classified = classifyDeliveryFailure(error);
      const safeError = cleanText(classified.detail || "Retry failed", 500);
      const nextRetryCount = Number(lead.retry_count || 0) + 1;
      const maxRetryCount = Number(lead.max_retry_count || 3);
      const retryAllowed = shouldRetryLead({
        retryCount: nextRetryCount,
        maxRetryCount,
        failureKind: classified.kind,
      });
      const nextRetryAt = retryAllowed ? computeNextRetryAt(nextRetryCount) : null;
      await db
        .update(chatLeads)
        .set({
          delivery_status: "failed",
          delivery_error: safeError,
          next_retry_at: nextRetryAt,
        })
        .where(eq(chatLeads.id, lead.id));
      await logLeadDeliveryEvent({
        leadId: lead.id,
        organizationId,
        chatbotId: lead.chatbot_id,
        eventType: "failed",
        message: "Manual retry failed",
        errorCode: classified.code,
        errorDetail: safeError,
      });
      await logLeadDeliveryEvent({
        leadId: lead.id,
        organizationId,
        chatbotId: lead.chatbot_id,
        eventType: retryAllowed ? "retry_scheduled" : "retry_skipped",
        message: retryAllowed
          ? `Retry scheduled for ${nextRetryAt}`
          : "Retry skipped due to permanent failure or retry limit",
      });

      return NextResponse.json(
        {
          ok: false,
          lead_id: lead.id,
          delivery_status: "failed",
          error: "Retry failed",
          message: safeError,
        },
        { status: 400 }
      );
    }
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to retry lead", message: cleanText(error?.message, 300) },
      { status: 500 }
    );
  }
}
