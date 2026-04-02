import { and, asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "crypto";
import { db } from "@/db/client";
import { chatBotMetadata, chatLeads, metadata } from "@/db/schema";
import { loadChatbotSalesConfig } from "@/lib/load-chatbot-sales-config";
import { resolveLeadRecipientEmail } from "@/lib/resolve-lead-recipient";
import { sendLeadEmail } from "@/lib/send-lead-email";
import { ensureLeadDeliveryAuditTable, logLeadDeliveryEvent } from "@/lib/lead-delivery-audit";
import { ensureLeadDeliveryCompatibilityColumns } from "@/lib/lead-delivery-compat";
import { ensureLeadRetryRunsTable, insertLeadRetryRun } from "@/lib/lead-retry-runs";
import {
  classifyDeliveryFailure,
  computeNextRetryAt,
  shouldRetryLead,
} from "@/lib/lead-retry-policy";

type RetryTriggerType = "manual" | "cron";

type ProcessLeadRetriesParams = {
  organizationId?: string | null;
  triggerType: RetryTriggerType;
  batchSize?: number;
};

export type ProcessLeadRetriesResult = {
  ok: true;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  run_id: string;
  started_at: string;
  locked?: boolean;
};

const DEFAULT_BATCH_SIZE = 20;
const MAX_BATCH_SIZE = 50;

let activeRetryRun: { runId: string; startedAt: string } | null = null;

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function resolveBatchSize(requested?: number) {
  if (typeof requested !== "number" || !Number.isFinite(requested)) return DEFAULT_BATCH_SIZE;
  const normalized = Math.floor(requested);
  if (normalized <= 0) return DEFAULT_BATCH_SIZE;
  return Math.min(normalized, MAX_BATCH_SIZE);
}

async function storeRetryRunSummary(input: {
  runId: string;
  organizationId?: string | null;
  triggerType: RetryTriggerType;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  createdAt: string;
}) {
  await insertLeadRetryRun({
    id: input.runId,
    organizationId: input.organizationId,
    triggerType: input.triggerType,
    processed: input.processed,
    succeeded: input.succeeded,
    failed: input.failed,
    skipped: input.skipped,
    createdAt: input.createdAt,
  });
}

export async function processLeadRetries(
  params: ProcessLeadRetriesParams
): Promise<ProcessLeadRetriesResult> {
  if (activeRetryRun) {
    return {
      ok: true,
      processed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      run_id: activeRetryRun.runId,
      started_at: activeRetryRun.startedAt,
      locked: true,
    };
  }

  const startedAt = new Date().toISOString();
  const runId = randomUUID();
  activeRetryRun = { runId, startedAt };

  const organizationId = clean(params.organizationId, 120) || null;
  const triggerType: RetryTriggerType = params.triggerType === "cron" ? "cron" : "manual";
  const batchSize = resolveBatchSize(params.batchSize);

  try {
    await ensureLeadDeliveryCompatibilityColumns();
    await ensureLeadDeliveryAuditTable();
    await ensureLeadRetryRunsTable();

    const whereParts = [
      eq(chatLeads.delivery_status, "failed"),
      sql`coalesce(${chatLeads.retry_count}, 0) < coalesce(${chatLeads.max_retry_count}, 3)`,
      sql`${chatLeads.next_retry_at} IS NOT NULL`,
      sql`${chatLeads.next_retry_at}::timestamptz <= now()`,
    ];
    if (organizationId) {
      whereParts.push(eq(chatLeads.organization_id, organizationId));
    }

    const leads = await db
      .select({
        id: chatLeads.id,
        organization_id: chatLeads.organization_id,
        chatbot_id: chatLeads.chatbot_id,
        conversation_id: chatLeads.conversation_id,
        email: chatLeads.email,
        name: chatLeads.name,
        note: chatLeads.note,
        created_at: chatLeads.created_at,
        lead_answers_json: chatLeads.lead_answers_json,
        lead_email_context_json: chatLeads.lead_email_context_json,
        retry_count: chatLeads.retry_count,
        max_retry_count: chatLeads.max_retry_count,
        owner_email: chatBotMetadata.user_email,
        workspace_name: metadata.business_name,
      })
      .from(chatLeads)
      .innerJoin(chatBotMetadata, eq(chatBotMetadata.id, chatLeads.chatbot_id))
      .leftJoin(metadata, eq(metadata.organization_id, chatBotMetadata.organization_id))
      .where(and(...whereParts))
      .orderBy(asc(chatLeads.next_retry_at))
      .limit(batchSize);

    let processed = 0;
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;

    for (const lead of leads) {
      const leadOrganizationId = clean(lead.organization_id, 120);
      if (!leadOrganizationId) {
        skipped += 1;
        continue;
      }
      processed += 1;
      const nowIso = new Date().toISOString();
      const nextRetryCount = Number(lead.retry_count || 0) + 1;

      const claimedRows = await db
        .update(chatLeads)
        .set({
          retry_count: nextRetryCount,
          last_retry_at: nowIso,
          last_delivery_attempt_at: nowIso,
          next_retry_at: null,
        })
        .where(
          and(
            eq(chatLeads.id, lead.id),
            sql`coalesce(${chatLeads.retry_count}, 0) = ${Number(lead.retry_count || 0)}`
          )
        )
        .returning({ id: chatLeads.id });
      if (claimedRows.length === 0) {
        skipped += 1;
        continue;
      }

      await logLeadDeliveryEvent({
        leadId: lead.id,
        organizationId: leadOrganizationId,
        chatbotId: lead.chatbot_id,
        eventType: "send_attempt",
        message: `Retry attempt started (${triggerType})`,
      });

      try {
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
            organization_id: leadOrganizationId,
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
          organizationId: leadOrganizationId,
          chatbotId: lead.chatbot_id,
          eventType: "sent",
          message: `Lead delivered by retry runner (${triggerType})`,
        });
        succeeded += 1;
      } catch (error: unknown) {
        const classified = classifyDeliveryFailure(error);
        const safeError = clean(classified.detail || "Retry failed", 500);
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
          organizationId: leadOrganizationId,
          chatbotId: lead.chatbot_id,
          eventType: "failed",
          message: `Retry failed (${triggerType})`,
          errorCode: classified.code,
          errorDetail: safeError,
        });
        await logLeadDeliveryEvent({
          leadId: lead.id,
          organizationId: leadOrganizationId,
          chatbotId: lead.chatbot_id,
          eventType: retryAllowed ? "retry_scheduled" : "retry_skipped",
          message: retryAllowed
            ? `Retry scheduled for ${nextRetryAt}`
            : "Retry skipped due to permanent failure or retry limit",
        });
        failed += 1;
        if (!retryAllowed) skipped += 1;
      }
    }

    await storeRetryRunSummary({
      runId,
      organizationId,
      triggerType,
      processed,
      succeeded,
      failed,
      skipped,
      createdAt: new Date().toISOString(),
    });

    return {
      ok: true,
      processed,
      succeeded,
      failed,
      skipped,
      run_id: runId,
      started_at: startedAt,
    };
  } finally {
    activeRetryRun = null;
  }
}
