import { NextResponse } from "next/server";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  chatLeadDeliveryEvents,
  chatLeads,
  leadRetryRuns,
  workspaceSmtpSettings,
} from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { ensureLeadDeliveryAuditTable } from "@/lib/lead-delivery-audit";
import { ensureLeadDeliveryCompatibilityColumns } from "@/lib/lead-delivery-compat";
import { ensureLeadRetryRunsTable } from "@/lib/lead-retry-runs";

function hasDefaultSmtpConfigured() {
  const host = process.env.ZEDCHAT_SMTP_HOST || process.env.SMTP_HOST;
  const username =
    process.env.ZEDCHAT_SMTP_USERNAME || process.env.SMTP_USERNAME || process.env.SMTP_USER;
  const password =
    process.env.ZEDCHAT_SMTP_PASSWORD || process.env.SMTP_PASSWORD || process.env.SMTP_PASS;
  const fromEmail =
    process.env.ZEDCHAT_DEFAULT_FROM_EMAIL || process.env.ZEDCHAT_SMTP_FROM_EMAIL;
  return Boolean(host && username && password && fromEmail);
}

export async function GET() {
  try {
    await ensureLeadDeliveryCompatibilityColumns();
    await ensureLeadDeliveryAuditTable();
    await ensureLeadRetryRunsTable();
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

    const [leadCountRows, pendingRetryRows, retryDueRows, recentEvents, smtpRow, lastRetryRun] =
      await Promise.all([
        db
          .select({
            delivery_status: chatLeads.delivery_status,
            count: sql<number>`count(*)::int`,
          })
          .from(chatLeads)
          .where(eq(chatLeads.organization_id, organizationId))
          .groupBy(chatLeads.delivery_status),
        db
          .select({
            count: sql<number>`count(*)::int`,
          })
          .from(chatLeads)
          .where(
            and(
              eq(chatLeads.organization_id, organizationId),
              eq(chatLeads.delivery_status, "failed"),
              sql`${chatLeads.next_retry_at} IS NOT NULL`,
              sql`coalesce(${chatLeads.retry_count}, 0) < coalesce(${chatLeads.max_retry_count}, 3)`
            )
          ),
        db
          .select({
            count: sql<number>`count(*)::int`,
          })
          .from(chatLeads)
          .where(
            and(
              eq(chatLeads.organization_id, organizationId),
              eq(chatLeads.delivery_status, "failed"),
              sql`${chatLeads.next_retry_at} IS NOT NULL`,
              sql`coalesce(${chatLeads.retry_count}, 0) < coalesce(${chatLeads.max_retry_count}, 3)`,
              sql`${chatLeads.next_retry_at}::timestamptz <= now()`
            )
          ),
        db
          .select({
            id: chatLeadDeliveryEvents.id,
            lead_id: chatLeadDeliveryEvents.lead_id,
            event_type: chatLeadDeliveryEvents.event_type,
            message: chatLeadDeliveryEvents.message,
            error_code: chatLeadDeliveryEvents.error_code,
            error_detail: chatLeadDeliveryEvents.error_detail,
            created_at: chatLeadDeliveryEvents.created_at,
          })
          .from(chatLeadDeliveryEvents)
          .where(eq(chatLeadDeliveryEvents.organization_id, organizationId))
          .orderBy(desc(chatLeadDeliveryEvents.created_at))
          .limit(10),
        db
          .select({
            smtp_enabled: workspaceSmtpSettings.smtp_enabled,
            smtp_use_custom_sender: workspaceSmtpSettings.smtp_use_custom_sender,
            smtp_host: workspaceSmtpSettings.smtp_host,
            smtp_port: workspaceSmtpSettings.smtp_port,
            smtp_username: workspaceSmtpSettings.smtp_username,
            smtp_password_encrypted: workspaceSmtpSettings.smtp_password_encrypted,
            smtp_from_email: workspaceSmtpSettings.smtp_from_email,
          })
          .from(workspaceSmtpSettings)
          .where(eq(workspaceSmtpSettings.organization_id, organizationId))
          .limit(1)
          .then((rows) => rows[0] ?? null),
        db
          .select({
            id: leadRetryRuns.id,
            organization_id: leadRetryRuns.organization_id,
            trigger_type: leadRetryRuns.trigger_type,
            processed: leadRetryRuns.processed,
            succeeded: leadRetryRuns.succeeded,
            failed: leadRetryRuns.failed,
            skipped: leadRetryRuns.skipped,
            created_at: leadRetryRuns.created_at,
          })
          .from(leadRetryRuns)
          .where(
            or(
              eq(leadRetryRuns.organization_id, organizationId),
              sql`${leadRetryRuns.organization_id} IS NULL`
            )
          )
          .orderBy(desc(leadRetryRuns.created_at))
          .limit(1)
          .then((rows) => rows[0] ?? null),
      ]);

    const sentCount =
      leadCountRows.find((row) => String(row.delivery_status) === "sent")?.count ?? 0;
    const failedCount =
      leadCountRows.find((row) => String(row.delivery_status) === "failed")?.count ?? 0;
    const pendingCount =
      leadCountRows.find((row) => String(row.delivery_status) === "pending")?.count ?? 0;
    const pendingRetryCount = pendingRetryRows[0]?.count ?? 0;
    const retryQueueDueCount = retryDueRows[0]?.count ?? 0;

    const customSmtpConfigured =
      Boolean(smtpRow?.smtp_enabled) &&
      Boolean(smtpRow?.smtp_use_custom_sender) &&
      Boolean(smtpRow?.smtp_host) &&
      Boolean(smtpRow?.smtp_port) &&
      Boolean(smtpRow?.smtp_username) &&
      Boolean(smtpRow?.smtp_password_encrypted) &&
      Boolean(smtpRow?.smtp_from_email);

    const retryAutomationEnabled = Boolean(process.env.INTERNAL_CRON_KEY);

    return NextResponse.json({
      smtp_configured: customSmtpConfigured || hasDefaultSmtpConfigured(),
      smtp_source: customSmtpConfigured ? "custom" : "default_or_missing",
      retry_automation_enabled: retryAutomationEnabled,
      retry_automation_status: retryAutomationEnabled
        ? "configured"
        : "not_configured",
      counts: {
        sent: sentCount,
        failed: failedCount,
        pending: pendingCount,
        pending_retry: pendingRetryCount,
        retry_queue_due: retryQueueDueCount,
      },
      last_retry_run: lastRetryRun
        ? {
            id: lastRetryRun.id,
            organization_id: lastRetryRun.organization_id,
            trigger_type: lastRetryRun.trigger_type,
            processed: Number(lastRetryRun.processed || 0),
            succeeded: Number(lastRetryRun.succeeded || 0),
            failed: Number(lastRetryRun.failed || 0),
            skipped: Number(lastRetryRun.skipped || 0),
            created_at: lastRetryRun.created_at,
          }
        : null,
      recent_events: recentEvents,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to load delivery health",
        message: String(error?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
