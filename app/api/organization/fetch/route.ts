import { db } from "@/db/client";
import { metadata } from "@/db/schema";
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

    const [metadataRecord] = await db
      .select()
      .from(metadata)
      .where(
        and(
          eq(metadata.user_email, orgCtx.userEmail),
          eq(metadata.organization_id, orgCtx.activeOrganizationId)
        )
      );

    const organization = {
      ...(metadataRecord || []),
      id: orgCtx.activeOrganizationId,
    };

    return NextResponse.json({ organization });
  } catch (error) {
    return new Response("Internal Server Error", { status: 500 });
  }
}
