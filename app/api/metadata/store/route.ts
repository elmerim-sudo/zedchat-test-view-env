import { db } from "@/db/client";
import { metadata } from "@/db/schema";
import { ensureOrganizationColumns, resolveActiveOrganizationContext } from "@/lib/organization-context";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  await ensureOrganizationColumns();
  const orgCtx = await resolveActiveOrganizationContext();

  if (!orgCtx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { business_name, website_url, external_links } = await req.json();

  if (!business_name || !website_url) {
    return NextResponse.json(
      { error: "Missing business name or website URL" },
      { status: 400 }
    );
  }

  const metadataResponse = await db.insert(metadata).values({
    user_email: orgCtx.userEmail,
    organization_id: orgCtx.activeOrganizationId,
    business_name,
    website_url,
    external_links,
  });

  (await cookies()).set(
    "metadata",
    JSON.stringify({
      business_name,
      organization_id: orgCtx.activeOrganizationId,
    })
  );

  return NextResponse.json({ metadataResponse }, { status: 201 });
}
