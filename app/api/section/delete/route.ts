import { db } from "@/db/client";
import { sections } from "@/db/schema";
import { ensureOrganizationColumns, resolveActiveOrganizationContext } from "@/lib/organization-context";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function DELETE(req: Request) {
  try {
    await ensureOrganizationColumns();
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await req.json();

    if (!id) {
      return NextResponse.json(
        { error: "Section ID is required" },
        { status: 400 }
      );
    }

    const section = await db
      .select()
      .from(sections)
      .where(
        and(
          eq(sections.user_email, orgCtx.userEmail),
          eq(sections.organization_id, orgCtx.activeOrganizationId),
          eq(sections.id, id)
        )
      );

    if (!section) {
      return NextResponse.json(
        { error: "You can't delete this section!" },
        { status: 404 }
      );
    }

    const response = await db
      .delete(sections)
      .where(
        and(
          eq(sections.id, id),
          eq(sections.user_email, orgCtx.userEmail),
          eq(sections.organization_id, orgCtx.activeOrganizationId)
        )
      );

    return NextResponse.json(response);
  } catch (error) {
    console.error("Error deleting section:", error);
    return NextResponse.json(
      { error: "Failed to delete section" },
      { status: 500 }
    );
  }
}
