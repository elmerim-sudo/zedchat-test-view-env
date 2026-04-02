import { db } from "@/db/client";
import { teamMembers, user, workspaceDeletions } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { and, eq, inArray, or, sql } from "drizzle-orm";

export async function ensureOrganizationColumns() {
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "knowledge_source" ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "conversation" ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
  await db.execute(sql`
    ALTER TABLE "metadata" ADD COLUMN IF NOT EXISTS "organization_id" text;
  `);
}

export async function ensureWorkspaceDeletionTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "workspace_deletions" (
      "organization_id" text PRIMARY KEY,
      "deleted_at" text NOT NULL DEFAULT now(),
      "deleted_by_email" text NOT NULL,
      "reason" text
    );
  `);
}

export async function resolveActiveOrganizationContext() {
  await ensureWorkspaceDeletionTable();
  const sessionUser = await isAuthorized();
  if (!sessionUser?.email) return null;

  const [dbUser] = await db
    .select({
      id: user.id,
      email: user.email,
      organization_id: user.organization_id,
    })
    .from(user)
    .where(eq(user.email, sessionUser.email))
    .limit(1);

  if (!dbUser?.email) return null;

  const requestedOrganizationId =
    typeof sessionUser.organization_id === "string" && sessionUser.organization_id
      ? sessionUser.organization_id
      : dbUser.organization_id;

  const memberships = await db
    .select({
      organization_id: teamMembers.organization_id,
    })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.user_email, dbUser.email),
        eq(teamMembers.organization_id, requestedOrganizationId),
        or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
      )
    )
    ;

  const membershipIds = memberships.map((m) => m.organization_id).filter(Boolean);
  const candidateIds = Array.from(
    new Set([requestedOrganizationId, dbUser.organization_id, ...membershipIds].filter(Boolean))
  );
  const deletedRows = candidateIds.length
    ? await db
        .select({ organization_id: workspaceDeletions.organization_id })
        .from(workspaceDeletions)
        .where(inArray(workspaceDeletions.organization_id, candidateIds))
    : [];
  const deletedSet = new Set(deletedRows.map((row) => row.organization_id));

  const membershipSet = new Set(membershipIds);
  let activeOrganizationId: string | null = null;
  if (
    requestedOrganizationId &&
    membershipSet.has(requestedOrganizationId) &&
    !deletedSet.has(requestedOrganizationId)
  ) {
    activeOrganizationId = requestedOrganizationId;
  } else if (dbUser.organization_id && !deletedSet.has(dbUser.organization_id)) {
    activeOrganizationId = dbUser.organization_id;
  } else {
    activeOrganizationId =
      membershipIds.find((organizationId) => !deletedSet.has(organizationId)) || null;
  }
  if (!activeOrganizationId) return null;

  return {
    userId: dbUser.id,
    userEmail: dbUser.email,
    activeOrganizationId,
  };
}

export async function userHasOrganizationAccess(
  userEmail: string,
  organizationId: string
) {
  await ensureWorkspaceDeletionTable();
  const [deleted] = await db
    .select({ organization_id: workspaceDeletions.organization_id })
    .from(workspaceDeletions)
    .where(eq(workspaceDeletions.organization_id, organizationId))
    .limit(1);
  if (deleted?.organization_id) return false;

  const [dbUser] = await db
    .select({ organization_id: user.organization_id })
    .from(user)
    .where(eq(user.email, userEmail))
    .limit(1);

  if (dbUser?.organization_id === organizationId) return true;

  const [membership] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.user_email, userEmail),
        eq(teamMembers.organization_id, organizationId),
        or(eq(teamMembers.status, "active"), eq(teamMembers.status, "pending"))
      )
    )
    .limit(1);

  return Boolean(membership?.id);
}
