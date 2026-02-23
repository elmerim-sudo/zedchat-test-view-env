// /app/api/auth/oauth/callback/route.ts
import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

function pick(obj: any, paths: string[]) {
  for (const p of paths) {
    const v = p.split(".").reduce((acc, k) => (acc ? acc[k] : undefined), obj);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

export async function GET(req: Request) {
  const url = new URL(req.url);

  const err = url.searchParams.get("error");
  const errDesc = url.searchParams.get("error_description");
  if (err) {
    return NextResponse.json(
      { error: err, error_description: errDesc || null },
      { status: 400 }
    );
  }

  const code = url.searchParams.get("code");
  if (!code) {
    return NextResponse.json(
      { error: "missing code", params: Object.fromEntries(url.searchParams.entries()) },
      { status: 400 }
    );
  }

  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/oauth/callback`;

  // ✅ Scalekit: code -> authResult
  const authResult: any = await (scalekit as any).authenticateWithCode(code, redirectUri);

  const accessToken = authResult?.accessToken;
  const expiresIn = authResult?.expiresIn;

  // ✅ user/org info (polut vaihtelee, siksi pick)
  const email = pick(authResult, [
    "user.email",
    "user.profile.email",
    "user.primaryEmail",
    "profile.email",
    "data.user.email",
  ]);

  const organizationId = pick(authResult, [
    "user.organization_id",
    "user.organizationId",
    "user.orgId",
    "organization_id",
    "organizationId",
    "orgId",
    "data.user.organization_id",
    "data.user.organizationId",
  ]);

  if (!accessToken) {
    return NextResponse.json(
      { error: "Token exchange failed", keys: Object.keys(authResult || {}) },
      { status: 500 }
    );
  }

  // 🔒 TÄRKEÄ: älä päästä ilman email+orgId koska sun middleware vaatii ne
  if (typeof email !== "string" || !email.includes("@") || typeof organizationId !== "string") {
    return NextResponse.json(
      {
        error: "Missing user identity for session cookie",
        got: { email: email ?? null, organizationId: organizationId ?? null },
        keys: Object.keys(authResult || {}),
      },
      { status: 500 }
    );
  }

  const res = NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard`);

  // ✅ Scalekit token (jos käytät myöhemmin API-kutsuissa)
  res.cookies.set("accessToken", String(accessToken), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: typeof expiresIn === "number" ? Math.max(60, expiresIn - 60) : 60 * 15,
  });

  // ✅ TÄMÄ on se ratkaisu: tee sama cookie mitä middleware jo ymmärtää
  res.cookies.set(
    "user_session",
    JSON.stringify({ email, organization_id: organizationId }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 7, // 7 päivää (säädä)
    }
  );

  return res;
}