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
  try {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!appUrl) {
      return NextResponse.json({ error: "NEXT_PUBLIC_APP_URL missing" }, { status: 500 });
    }

    const url = new URL(req.url);

    const err = url.searchParams.get("error");
    const errDesc = url.searchParams.get("error_description");
    if (err) {
      return NextResponse.redirect(
        `${appUrl}/login?error=${encodeURIComponent(err)}&error_description=${encodeURIComponent(errDesc || "")}`
      );
    }

    const code = url.searchParams.get("code");
    if (!code) {
      return NextResponse.redirect(`${appUrl}/login?error=missing_code`);
    }

    const redirectUri = `${appUrl}/api/auth/oauth/callback`;

    const authResult: any = await (scalekit as any).authenticateWithCode(code, redirectUri);

    const accessToken = pick(authResult, [
      "accessToken",
      "access_token",
      "data.accessToken",
      "data.access_token",
      "tokens.accessToken",
      "tokens.access_token",
    ]);

    const refreshToken = pick(authResult, [
      "refreshToken",
      "refresh_token",
      "data.refreshToken",
      "data.refresh_token",
      "tokens.refreshToken",
      "tokens.refresh_token",
    ]);

    const idToken = pick(authResult, [
      "idToken",
      "id_token",
      "data.idToken",
      "data.id_token",
      "tokens.idToken",
      "tokens.id_token",
    ]);

    const expiresIn = pick(authResult, [
      "expiresIn",
      "expires_in",
      "data.expiresIn",
      "data.expires_in",
      "tokens.expiresIn",
      "tokens.expires_in",
    ]);

    const email = pick(authResult, [
      "user.email",
      "user.profile.email",
      "user.primaryEmail",
      "profile.email",
      "data.user.email",
      "data.profile.email",
      "email",
    ]);

    if (!accessToken) {
      return NextResponse.json(
        { error: "Token exchange failed", keys: Object.keys(authResult || {}) },
        { status: 500 }
      );
    }

    if (typeof email !== "string" || !email.includes("@")) {
      return NextResponse.json(
        {
          error: "Missing email from auth result",
          keys: Object.keys(authResult || {}),
        },
        { status: 500 }
      );
    }

    // ✅ Hae organization_id omasta tietokannasta
    const rows = await sql`
      select organization_id
      from "user"
      where email = ${email}
      limit 1
    `;

    if (!rows?.length) {
      return NextResponse.redirect(`${appUrl}/login?error=user_not_found`);
    }

    const organizationId = (rows[0] as any).organization_id;

    if (!organizationId || typeof organizationId !== "string") {
      return NextResponse.redirect(`${appUrl}/login?error=missing_org`);
    }

    const res = NextResponse.redirect(`${appUrl}/dashboard`);

    // ✅ Auth callbackeissa LAX on turvallisempi redirectien kanssa
    const cookieBase = {
      httpOnly: true as const,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      path: "/",
    };

    res.cookies.set("accessToken", String(accessToken), {
      ...cookieBase,
      maxAge: typeof expiresIn === "number" ? Math.max(60, expiresIn - 60) : 60 * 15,
    });

    if (refreshToken) {
      res.cookies.set("refreshToken", String(refreshToken), {
        ...cookieBase,
        path: "/auth/refresh",
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    if (idToken) {
      res.cookies.set("idToken", String(idToken), {
        ...cookieBase,
        maxAge: 60 * 60 * 24,
      });
    }

    // ✅ middleware tarvitsee tämän
    res.cookies.set(
      "user_session",
      JSON.stringify({ email, organization_id: organizationId }),
      {
        ...cookieBase,
        maxAge: 60 * 60 * 24 * 7,
      }
    );

    return res;
  } catch (err: any) {
    console.error("[OAUTH CALLBACK ERROR]", err?.message || err, err?.stack);
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_callback_failed`
    );
  }
}