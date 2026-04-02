import { db } from "@/db/client";
import { metadata } from "@/db/schema";
import { ensureOrganizationColumns, resolveActiveOrganizationContext } from "@/lib/organization-context";
import { and, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    await ensureOrganizationColumns();
    const orgCtx = await resolveActiveOrganizationContext();
    if (!orgCtx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const cookieStore = await cookies();

    const [record] = await db
      .select()
      .from(metadata)
      .where(
        and(
          eq(metadata.user_email, orgCtx.userEmail),
          eq(metadata.organization_id, orgCtx.activeOrganizationId)
        )
      );

    if (record) {
      cookieStore.set(
        "metadata",
        JSON.stringify({ business_name: record.business_name }),
        {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          maxAge: 60 * 60 * 24 * 30, // 30 days
          path: "/",
        }
      );

      return NextResponse.json(
        {
          exists: true,
          source: "database",
          data: record,
        },
        { status: 200 }
      );
    }

    return NextResponse.json({ exists: false, data: null }, { status: 200 });
  } catch (error) {
    console.error("Metadata fetch error:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
