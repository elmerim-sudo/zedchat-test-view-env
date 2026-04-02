import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";
import { isDashboardLocale, LOCALE_COOKIE } from "@/lib/i18n/config";
import { neon } from "@neondatabase/serverless";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sql = neon(process.env.DATABASE_URL!);

function getCanonicalAppUrl() {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://zedchat.app";
  return raw.replace(/\/$/, "");
}

function pick(obj: any, paths: string[]) {
  for (const p of paths) {
    const v = p.split(".").reduce((acc, k) => (acc ? acc[k] : undefined), obj);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function parseCookieValue(cookieHeader: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export async function GET(req: Request) {
  const appUrl = getCanonicalAppUrl();

  try {
    const url = new URL(req.url);

    const err = url.searchParams.get("error");
    const errDesc = url.searchParams.get("error_description");
    if (err) {
      return NextResponse.redirect(
        `${appUrl}/login?error=${encodeURIComponent(err)}&error_description=${encodeURIComponent(errDesc || "")}`
      );
    }

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";

    if (!code) {
      return NextResponse.redirect(`${appUrl}/login?error=missing_code`);
    }

    // ✅ State validation
    const cookieHeader = req.headers.get("cookie") || "";
    const stateCookie = parseCookieValue(cookieHeader, "oauth_state");

    if (!stateCookie || !state || stateCookie !== state) {
      return NextResponse.redirect(`${appUrl}/login?error=invalid_state`);
    }

    const redirectUri = `${appUrl}/auth/oauth/callback`;

    const authResult: any = await (scalekit as any).authenticateWithCode(
      code,
      redirectUri
    );

    // DEBUG tarvittaessa:
    // console.log("[OAUTH CALLBACK RESULT]", JSON.stringify(authResult, null, 2));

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

    if (!accessToken || typeof email !== "string" || !email.includes("@")) {
      console.error("[OAUTH CALLBACK] Missing token/email", authResult);
      return NextResponse.redirect(`${appUrl}/login?error=oauth_failed`);
    }

    // ✅ Hae orgId DB:stä (sama taulu mitä käytät muualla)
    const usersTable = process.env.NEON_USERS_TABLE || 'public."user"';

    const rows = await sql`
      select organization_id
      from ${sql.unsafe(usersTable)}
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

    const requestedRedirect = parseCookieValue(cookieHeader, "post_login_redirect");
    const safeRedirect =
      requestedRedirect && requestedRedirect.startsWith("/dashboard")
        ? requestedRedirect
        : "/dashboard";

    const res = NextResponse.redirect(`${appUrl}${safeRedirect}`);

    const zedLocaleRaw = parseCookieValue(cookieHeader, LOCALE_COOKIE);
    const oauthLocale = isDashboardLocale(zedLocaleRaw) ? zedLocaleRaw : null;
    if (oauthLocale) {
      await sql`
        ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "dashboard_locale" text;
      `;
      await sql`
        update "user"
        set dashboard_locale = ${oauthLocale}
        where email = ${email}
          and dashboard_locale is null
      `;
      res.cookies.set(LOCALE_COOKIE, oauthLocale, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      });
    }

    // siivoa temp-cookiet
    res.cookies.set("oauth_state", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    res.cookies.set("post_login_redirect", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    // ✅ Token-cookiet (LAX toimii paremmin redirect-flowssa)
    res.cookies.set("accessToken", String(accessToken), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge:
        typeof expiresIn === "number"
          ? Math.max(60, Number(expiresIn) - 60)
          : 60 * 15,
    });

    if (refreshToken) {
      res.cookies.set("refreshToken", String(refreshToken), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    if (idToken) {
      res.cookies.set("idToken", String(idToken), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24,
      });
    }

    // ✅ TÄRKEIN: middlewarelle luettava cookie
    res.cookies.set(
      "user_session",
      JSON.stringify({ email, organization_id: organizationId }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      }
    );

    return res;
  } catch (e: any) {
    console.error("[OAUTH CALLBACK ERROR]", e?.message || e, e?.stack);
    return NextResponse.redirect(`${appUrl}/login?error=oauth_callback_failed`);
  }
}