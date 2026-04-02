import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { organizationBilling, teamMembers, user, workspaceDeletions } from "@/db/schema";
import { and, eq, inArray, or } from "drizzle-orm";
import { isAuthorized } from "@/lib/isAuthorized";
import {
  ensureWorkspaceDeletionTable,
  userHasOrganizationAccess,
} from "@/lib/organization-context";

function parseDateMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return value.length >= 13 ? asNumber : asNumber * 1000;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ organizationId: string }> }
) {
  try {
    await ensureWorkspaceDeletionTable();
    const current = await isAuthorized();
    if (!current?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { organizationId: rawOrganizationId } = await params;
    const organizationId = String(rawOrganizationId || "").trim();
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
    }

    const hasAccess = await userHasOrganizationAccess(current.email, organizationId);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [currentMembership] = await db
      .select({
        role: teamMembers.role,
      })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.user_email, current.email),
          eq(teamMembers.organization_id, organizationId),
          or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
        )
      )
      .limit(1);

    const role = String(currentMembership?.role || "").toLowerCase();
    if (role !== "owner" && role !== "admin") {
      return NextResponse.json(
        { error: "Only owner or admin can delete a workspace." },
        { status: 403 }
      );
    }

    const [billing] = await db
      .select({
        subscription_status: organizationBilling.subscription_status,
        current_period_end: organizationBilling.current_period_end,
        cancel_at_period_end: organizationBilling.cancel_at_period_end,
      })
      .from(organizationBilling)
      .where(eq(organizationBilling.organization_id, organizationId))
      .limit(1);

    const subscriptionStatus = String(billing?.subscription_status || "");
    const hasActiveSubscription = subscriptionStatus === "active";
    const currentPeriodEndMs = parseDateMs(billing?.current_period_end ?? null);
    const hasPendingPaidPeriod =
      Boolean(billing?.cancel_at_period_end) &&
      currentPeriodEndMs !== null &&
      currentPeriodEndMs > Date.now();

    if (hasActiveSubscription || hasPendingPaidPeriod) {
      return NextResponse.json(
        {
          error:
            "You can only delete a workspace after its paid subscription has fully ended.",
        },
        { status: 409 }
      );
    }

    const [dbUser] = await db
      .select({ organization_id: user.organization_id })
      .from(user)
      .where(eq(user.email, current.email))
      .limit(1);

    const memberships = await db
      .select({
        organization_id: teamMembers.organization_id,
      })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.user_email, current.email),
          or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
        )
      );

    const candidateWorkspaceIds = Array.from(
      new Set([dbUser?.organization_id, ...memberships.map((m) => m.organization_id)].filter(Boolean))
    ) as string[];
    const deletedRows = candidateWorkspaceIds.length
      ? await db
          .select({ organization_id: workspaceDeletions.organization_id })
          .from(workspaceDeletions)
          .where(inArray(workspaceDeletions.organization_id, candidateWorkspaceIds))
      : [];
    const deletedSet = new Set(deletedRows.map((row) => row.organization_id));
    const remainingWorkspaceIds = candidateWorkspaceIds.filter(
      (id) => id !== organizationId && !deletedSet.has(id)
    );

    if (remainingWorkspaceIds.length === 0) {
      return NextResponse.json(
        {
          error:
            "Cannot delete your last workspace. Create another workspace before deleting this one.",
        },
        { status: 409 }
      );
    }

    const deletedAt = new Date().toISOString();
    await db
      .insert(workspaceDeletions)
      .values({
        organization_id: organizationId,
        deleted_at: deletedAt,
        deleted_by_email: current.email,
        reason: "deleted_by_owner_or_admin",
      })
      .onConflictDoUpdate({
        target: workspaceDeletions.organization_id,
        set: {
          deleted_at: deletedAt,
          deleted_by_email: current.email,
          reason: "deleted_by_owner_or_admin",
        },
      });

    await db
      .update(teamMembers)
      .set({ status: "deleted" })
      .where(eq(teamMembers.organization_id, organizationId));

    const nextOrganizationId = remainingWorkspaceIds[0];
    if (dbUser?.organization_id === organizationId) {
      await db
        .update(user)
        .set({ organization_id: nextOrganizationId })
        .where(eq(user.email, current.email));
    }

    const res = NextResponse.json(
      { success: true, organizationId, switchedToOrganizationId: nextOrganizationId },
      { status: 200 }
    );

    const sessionOrganizationId = String(current.organization_id || "");
    if (!sessionOrganizationId || sessionOrganizationId === organizationId) {
      res.cookies.set(
        "user_session",
        JSON.stringify({
          email: current.email,
          organization_id: nextOrganizationId,
        }),
        {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: 60 * 60 * 24 * 7,
        }
      );
    }

    return res;
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to delete workspace", message: error?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
