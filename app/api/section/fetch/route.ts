import { db } from "@/db/client";
import { sections } from "@/db/schema";
import { ensureOrganizationColumns, resolveActiveOrganizationContext } from "@/lib/organization-context";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    await ensureOrganizationColumns();
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const response = await db
      .select()
      .from(sections)
      .where(
        and(
          eq(sections.user_email, orgCtx.userEmail),
          eq(sections.organization_id, orgCtx.activeOrganizationId)
        )
      );

    return NextResponse.json(response);
  } catch (error) {
    console.error("Error fetching sections:", error);
    return NextResponse.json(
      { error: "Failed to fetch sections" },
      { status: 500 }
    );
  }
}
