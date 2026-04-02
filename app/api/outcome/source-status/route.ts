import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/isAuthorized";
import { getSourceReadiness } from "@/lib/outcome-source-readiness";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { validateOutcomeSource } from "@/lib/validate-outcome-sources";

export async function GET() {
  try {
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId =
      orgCtx?.activeOrganizationId || (sessionUser.organization_id as string | undefined);
    if (!organizationId) {
      return NextResponse.json({ error: "Missing active workspace" }, { status: 400 });
    }

    const [products, booking] = await Promise.all([
      validateOutcomeSource({ organizationId, mode: "product" }),
      validateOutcomeSource({ organizationId, mode: "booking" }),
    ]);

    const pr = getSourceReadiness(products);
    const br = getSourceReadiness(booking);

    return NextResponse.json({
      products: {
        displayName: "Products",
        status: pr.status,
        hint: pr.hint,
        rowCount: products.found ? products.rowCount : 0,
        knowledgeSourceName: products.sourceName ?? null,
      },
      booking: {
        displayName: "Booking",
        status: br.status,
        hint: br.hint,
        rowCount: booking.found ? booking.rowCount : 0,
        knowledgeSourceName: booking.sourceName ?? null,
      },
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: "Failed to load source status",
        message: String((error as Error)?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
