import { NextResponse } from "next/server";
import { db } from "@/db/client";
import {
  chatBotMetadata,
  metadata,
  organizationBilling,
  teamMembers,
  user,
  widgets,
  workspaceDeletions,
} from "@/db/schema";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { isAuthorized } from "@/lib/isAuthorized";
import scalekit from "@/lib/scalekit";
import { isActiveWorkspacePro } from "@/lib/billing-access";
import { normalizePlanKey } from "@/lib/billing-plans";
import { logBillingTrace } from "@/lib/billing-trace";
import { ensureWorkspaceDeletionTable } from "@/lib/organization-context";

async function getCurrentUser() {
  const current = await isAuthorized();
  if (!current?.email) return null;
  const [dbUser] = await db
    .select({
      id: user.id,
      email: user.email,
      organization_id: user.organization_id,
      name: user.name,
    })
    .from(user)
    .where(eq(user.email, current.email))
    .limit(1);
  if (!dbUser) return null;
  const activeOrganizationId =
    typeof current.organization_id === "string" && current.organization_id
      ? current.organization_id
      : dbUser.organization_id;
  return {
    ...dbUser,
    active_organization_id: activeOrganizationId,
  };
}

export async function GET() {
  try {
    await ensureWorkspaceDeletionTable();
    const currentUser = await getCurrentUser();
    if (!currentUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const memberships = await db
      .select({
        organization_id: teamMembers.organization_id,
      })
      .from(teamMembers)
      .where(
        and(
          eq(teamMembers.user_email, currentUser.email),
          or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
        )
      );

    const membershipOrganizationIds = memberships
      .map((membership) => membership.organization_id)
      .filter(Boolean);
    const organizationIds = Array.from(
      new Set(
        [
          ...membershipOrganizationIds,
          currentUser.organization_id ? currentUser.organization_id : null,
        ].filter(Boolean) as string[]
      )
    );
    const deletedOrganizations = organizationIds.length
      ? await db
          .select({ organization_id: workspaceDeletions.organization_id })
          .from(workspaceDeletions)
          .where(inArray(workspaceDeletions.organization_id, organizationIds))
      : [];
    const deletedSet = new Set(deletedOrganizations.map((row) => row.organization_id));

    function roleRank(role: string) {
      const normalized = String(role || "").toLowerCase();
      if (normalized === "owner") return 3;
      if (normalized === "admin") return 2;
      if (normalized === "member") return 1;
      return 0;
    }

    const listedWorkspaces = await Promise.all(
      organizationIds.map(async (organizationId) => {
        if (deletedSet.has(organizationId)) return null;
        const [meta] = await db
          .select({
            business_name: metadata.business_name,
          })
          .from(metadata)
          .where(eq(metadata.organization_id, organizationId))
          .limit(1);

        const [billing] = await db
          .select({
            plan: organizationBilling.plan,
            subscription_status: organizationBilling.subscription_status,
            stripe_subscription_id: organizationBilling.stripe_subscription_id,
            current_period_end: organizationBilling.current_period_end,
            trial_end: organizationBilling.trial_end,
            cancel_at_period_end: organizationBilling.cancel_at_period_end,
          })
          .from(organizationBilling)
          .where(eq(organizationBilling.organization_id, organizationId))
          .limit(1);

        const [ownerMember] = await db
          .select({
            owner_membership_id: teamMembers.id,
            owner_name: teamMembers.name,
            owner_email: teamMembers.user_email,
            owner_created_at: teamMembers.created_at,
          })
          .from(teamMembers)
          .where(
            and(
              eq(teamMembers.organization_id, organizationId),
              eq(teamMembers.role, "owner"),
              eq(teamMembers.status, "active")
            )
          )
          .orderBy(sql`${teamMembers.created_at} asc nulls last`, teamMembers.id)
          .limit(1);
        if (!ownerMember) {
          const [firstActiveMember] = await db
            .select({
              owner_membership_id: teamMembers.id,
              owner_name: teamMembers.name,
              owner_email: teamMembers.user_email,
              owner_created_at: teamMembers.created_at,
            })
            .from(teamMembers)
            .where(
              and(
                eq(teamMembers.organization_id, organizationId),
                eq(teamMembers.status, "active")
              )
            )
            .orderBy(sql`${teamMembers.created_at} asc nulls last`, teamMembers.id)
            .limit(1);
          if (firstActiveMember) {
            await db
              .update(teamMembers)
              .set({ role: "owner" })
              .where(eq(teamMembers.id, firstActiveMember.owner_membership_id));
          }
        }
        const ownerCandidates = await db
          .select({
            owner_membership_id: teamMembers.id,
            owner_name: teamMembers.name,
            owner_email: teamMembers.user_email,
            owner_created_at: teamMembers.created_at,
          })
          .from(teamMembers)
          .where(
            and(
              eq(teamMembers.organization_id, organizationId),
              eq(teamMembers.role, "owner"),
              eq(teamMembers.status, "active")
            )
          )
          .orderBy(sql`${teamMembers.created_at} asc nulls last`, teamMembers.id);
        const canonicalOwner = ownerCandidates[0] || null;
        if (ownerCandidates.length > 1) {
          const duplicateOwnerMembershipIds = ownerCandidates
            .slice(1)
            .map((owner) => owner.owner_membership_id)
            .filter(Boolean);
          if (duplicateOwnerMembershipIds.length > 0) {
            await db
              .update(teamMembers)
              .set({ role: "admin" })
              .where(inArray(teamMembers.id, duplicateOwnerMembershipIds));
          }
        }
        const [ownerUser] = canonicalOwner?.owner_email
          ? await db
              .select({ owner_user_id: user.id })
              .from(user)
              .where(eq(user.email, canonicalOwner.owner_email))
              .limit(1)
          : [{ owner_user_id: null as string | null }];

        const canUsePro = isActiveWorkspacePro({
          organization_id: organizationId,
          plan: billing?.plan ?? "free",
          subscription_status: billing?.subscription_status ?? null,
          current_period_end: billing?.current_period_end ?? null,
          trial_end: billing?.trial_end ?? null,
          cancel_at_period_end: billing?.cancel_at_period_end ?? false,
        });
        const effectivePlan = canUsePro
          ? normalizePlanKey(billing?.plan ?? "pro")
          : "free";

        const matchedMembershipRows = await db
          .select({
            membership_id: teamMembers.id,
            organization_id: teamMembers.organization_id,
            role: teamMembers.role,
            status: teamMembers.status,
            created_at: teamMembers.created_at,
          })
          .from(teamMembers)
          .where(
            and(
              eq(teamMembers.organization_id, organizationId),
              eq(teamMembers.user_email, currentUser.email),
              or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
            )
          )
          .orderBy(sql`${teamMembers.created_at} asc nulls last`, teamMembers.id);
        const activeMembershipRows = matchedMembershipRows
          .filter((membership) => String(membership.status || "").toLowerCase() === "active")
          .sort((a, b) => roleRank(String(b.role || "")) - roleRank(String(a.role || "")));
        const chosenMembershipRow = activeMembershipRows[0] || null;
        const currentUserRoleRaw = chosenMembershipRow
          ? String(chosenMembershipRow.role || "").toLowerCase()
          : "";
        const ownerEmailMatchesCurrentUser =
          Boolean(canonicalOwner?.owner_email) &&
          String(canonicalOwner?.owner_email || "").toLowerCase() ===
            String(currentUser.email || "").toLowerCase();
        const ownerUserIdMatchesCurrentUser =
          Boolean(ownerUser?.owner_user_id) &&
          String(ownerUser?.owner_user_id) === String(currentUser.id || "");
        const isLegacyPrimaryWorkspaceWithoutMembership =
          !chosenMembershipRow &&
          !canonicalOwner?.owner_email &&
          !ownerUser?.owner_user_id &&
          String(currentUser.organization_id || "") === String(organizationId);
        const fallbackCurrentUserRole: "owner" | null =
          ownerEmailMatchesCurrentUser ||
          ownerUserIdMatchesCurrentUser ||
          isLegacyPrimaryWorkspaceWithoutMembership
            ? "owner"
            : null;
        const currentUserRole: "owner" | "admin" | "member" | null =
          currentUserRoleRaw === "owner" || currentUserRoleRaw === "admin" || currentUserRoleRaw === "member"
            ? currentUserRoleRaw
            : chosenMembershipRow
            ? "member"
            : fallbackCurrentUserRole;
        const isOwnerForCurrentUser = currentUserRole === "owner";
        const isAdminForCurrentUser = currentUserRole === "admin";
        const workspaceName = meta?.business_name || `Workspace ${organizationId.slice(0, 8)}`;
        if (process.env.NODE_ENV !== "production") {
          console.log("[WORKSPACES] owner-role-debug", {
            workspace_id: organizationId,
            workspace_name: workspaceName,
            owner_user_id: ownerUser?.owner_user_id || null,
            owner_email: canonicalOwner?.owner_email || null,
            current_user_id: currentUser.id,
            current_user_email: currentUser.email,
            current_user_role: currentUserRole,
            matched_membership_rows: matchedMembershipRows,
            chosen_membership_row: chosenMembershipRow || null,
          });
        }
        const row = {
          id: organizationId,
          name: workspaceName,
          plan: effectivePlan,
          role: currentUserRole || "member",
          current_user_role: currentUserRole,
          billing_plan: billing?.plan ?? null,
          subscription_status: billing?.subscription_status || null,
          stripe_subscription_id: billing?.stripe_subscription_id || null,
          current_period_end: billing?.current_period_end || null,
          cancel_at_period_end: billing?.cancel_at_period_end ?? false,
          owner_user_id: ownerUser?.owner_user_id || null,
          owner_name: canonicalOwner?.owner_name || null,
          owner_email: canonicalOwner?.owner_email || null,
          is_owner_for_current_user: isOwnerForCurrentUser,
          is_admin_for_current_user: isAdminForCurrentUser,
          active: organizationId === currentUser.active_organization_id,
        };
        if (process.env.NODE_ENV !== "production") {
          console.log("[WORKSPACES API] workspace plan trace", {
            organization_id: organizationId,
            billing_row_found: Boolean(billing),
            billing_plan: billing?.plan ?? null,
            billing_subscription_status: billing?.subscription_status ?? null,
            effective_plan_returned: effectivePlan,
            subscription_status_returned: row.subscription_status,
          });
        }
        return row;
      })
    );
    let workspaces = listedWorkspaces.filter(Boolean) as Array<any>;
    if (workspaces.length > 0 && !workspaces.some((workspace) => workspace.active)) {
      workspaces = workspaces.map((workspace, index) => ({
        ...workspace,
        active:
          workspace.id === currentUser.organization_id
            ? true
            : index === 0 && !workspaces.some((item) => item.id === currentUser.organization_id),
      }));
    }

    logBillingTrace("api/workspaces", {
      activeOrganizationIdUI: currentUser.active_organization_id,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: null,
      apiWorkspacesActiveOrganizationId: currentUser.active_organization_id,
      can_use_pro_features: null,
      user_email: currentUser.email,
      db_default_organization_id: currentUser.organization_id,
      workspace_billing_rows: workspaces.map((workspace) => ({
        organization_id: workspace.id,
        current_user_role: workspace.current_user_role ?? null,
        plan: workspace.plan,
        subscription_status: workspace.subscription_status,
        stripe_subscription_id: workspace.stripe_subscription_id ?? null,
        active: workspace.active,
      })),
    });

    return NextResponse.json({ workspaces }, { status: 200 });
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to fetch workspaces", message: error?.message || "Unknown error" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    await ensureWorkspaceDeletionTable();
    const currentUser = await getCurrentUser();
    if (!currentUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const name = String(body?.name || "").trim();
    if (!name) {
      return NextResponse.json({ error: "Workspace name is required" }, { status: 400 });
    }

    const sdk: any = scalekit as any;
    let organizationId = "";

    try {
      if (typeof sdk.createOrganization === "function") {
        const created = await sdk.createOrganization({ name });
        organizationId = String(created?.id || created?.organizationId || "");
      } else if (sdk.organizations && typeof sdk.organizations.create === "function") {
        const created = await sdk.organizations.create({ name });
        organizationId = String(created?.id || created?.organizationId || "");
      }
    } catch (err) {
      console.error("[WORKSPACE CREATE] Scalekit organization create failed", err);
    }

    if (!organizationId) {
      organizationId = `org_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    }

    await db.insert(teamMembers).values({
      user_email: currentUser.email,
      name: currentUser.name || currentUser.email,
      organization_id: organizationId,
      role: "owner",
      status: "active",
    });

    await db.insert(metadata).values({
      user_email: currentUser.email,
      organization_id: organizationId,
      business_name: name,
      website_url: "",
      external_links: "",
    });

    const [chatbot] = await db
      .insert(chatBotMetadata)
      .values({
        user_email: currentUser.email,
        organization_id: organizationId,
      })
      .returning({ id: chatBotMetadata.id });

    if (chatbot?.id) {
      await db.insert(widgets).values({
        id: chatbot.id,
        organization_id: organizationId,
        name: "Chatbot",
        language: "fi",
      });
    }

    await db.insert(organizationBilling).values({
      organization_id: organizationId,
      plan: "free",
      subscription_status: "inactive",
    });

    const res = NextResponse.json(
      { success: true, organizationId, name, plan: "free" },
      { status: 201 }
    );
    res.cookies.set(
      "user_session",
      JSON.stringify({
        email: currentUser.email,
        organization_id: organizationId,
      }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      }
    );
    return res;
  } catch (error: any) {
    return NextResponse.json(
      { error: "Failed to create workspace", message: error?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
