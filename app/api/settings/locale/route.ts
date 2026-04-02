import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isDashboardLocale, LOCALE_COOKIE } from "@/lib/i18n/config";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const orgCtx = await resolveActiveOrganizationContext();
  if (!orgCtx) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { locale?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const locale = body.locale;
  if (!isDashboardLocale(locale)) {
    return NextResponse.json(
      { error: "Invalid locale. Use \"fi\" or \"en\"." },
      { status: 400 }
    );
  }

  await db
    .update(user)
    .set({ dashboard_locale: locale })
    .where(eq(user.email, orgCtx.userEmail));

  const res = NextResponse.json({ ok: true, locale });
  res.cookies.set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return res;
}
