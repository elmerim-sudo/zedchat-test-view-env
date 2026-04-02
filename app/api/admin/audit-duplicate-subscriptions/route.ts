import { NextResponse } from "next/server";
import { runDuplicateSubscriptionAudit } from "@/lib/stripe-duplicate-subscriptions-audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAuthorizedAuditRequest(req: Request): boolean {
  const configuredToken = String(process.env.ADMIN_AUDIT_TOKEN || "").trim();
  if (!configuredToken) return false;
  const provided = String(req.headers.get("x-admin-audit-token") || "").trim();
  return Boolean(provided && provided === configuredToken);
}

export async function GET(req: Request) {
  if (!isAuthorizedAuditRequest(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const report = await runDuplicateSubscriptionAudit();
    return NextResponse.json(report, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error: unknown) {
    console.error("[DUPLICATE SUBS AUDIT] failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Audit failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
