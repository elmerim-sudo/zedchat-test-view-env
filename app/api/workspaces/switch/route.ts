import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/isAuthorized";
import { userHasOrganizationAccess } from "@/lib/organization-context";

export async function POST(req: Request) {
  try {
    const current = await isAuthorized();
    if (!current?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const organizationId = String(body?.organizationId || "").trim();
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required" }, { status: 400 });
    }

    const hasAccess = await userHasOrganizationAccess(current.email, organizationId);
    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const res = NextResponse.json({ success: true, organizationId }, { status: 200 });
    res.cookies.set(
      "user_session",
      JSON.stringify({
        email: current.email,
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
      { error: "Failed to switch workspace", message: error?.message || "Unknown error" },
      { status: 500 }
    );
  }
}
