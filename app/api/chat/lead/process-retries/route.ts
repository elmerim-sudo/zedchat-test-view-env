import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { hasSmtpAdminAccess } from "@/lib/workspace-smtp";
import { processLeadRetries } from "@/lib/process-lead-retries";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export async function POST() {
  try {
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

    const result = await processLeadRetries({
      organizationId,
      triggerType: "manual",
      batchSize: 20,
    });

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      succeeded: result.succeeded,
      failed: result.failed,
      skipped: result.skipped,
      run_id: result.run_id,
      started_at: result.started_at,
      locked: Boolean(result.locked),
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to process retries",
        message: clean(error?.message || "Unknown error", 300),
      },
      { status: 500 }
    );
  }
}
