import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";
import { neon } from "@neondatabase/serverless";

export const runtime = "nodejs";

const sql = neon(process.env.DATABASE_URL!);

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
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=${encodeURIComponent(err)}&error_description=${encodeURIComponent(errDesc || "")}`
    );
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";

  if (!code) {
    return NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/login?error=missing_code`);
  }

  // ✅ validate state
  const cookieHeader = req.headers.get("cookie") || "";
  const m = cookieHeader.match(/(?:^|;\s*)oauth_state=([^;]+)/);
  const stateCookie = m ? decodeURIComponent(m[1]) : "";

  if (!stateCookie || !state || stateCookie !== state) {
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=invalid_state`
    );
  }

  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/auth/oauth/callback`;
  const authResult: any = await (scalekit as any).authenticateWithCode(code, redirectUri);

  const accessToken = authResult?.accessToken;
  const expiresIn = authResult?.expiresIn;

  const email = pick(authResult, ["user.email", "user.profile.email", "profile.email"]);
  if (!accessToken || typeof email !== "string" || !email.includes("@")) {
    return NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_failed`);
  }

  // ✅ HAE orgId sun oikeasta taulusta
  const usersTable = process.env.NEON_USERS_TABLE || "public.users";

  const rows = await sql`
    select organization_id
    from ${sql.unsafe(usersTable)}
    where email = ${email}
    limit 1
  `;

  if (!rows?.length) {
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=user_not_found`
    );
  }

  const organizationId = (rows[0] as any).organization_id;
  if (!organizationId) {
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=missing_org`
    );
  }

  const res = NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/dashboard`);

  // siivoa state-cookie
  res.cookies.set("oauth_state", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  // (optional) accessToken
  res.cookies.set("accessToken", String(accessToken), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: typeof expiresIn === "number" ? Math.max(60, expiresIn - 60) : 60 * 15,
  });

  // ✅ middleware-kelpoinen cookie (tämä on se lukko)
  res.cookies.set(
    "user_session",
    JSON.stringify({ email, organization_id: organizationId }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    }
  );

  return res;
}