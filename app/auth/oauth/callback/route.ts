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

function parseCookieValue(cookieHeader: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : "";
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);

    const err = url.searchParams.get("error");
    const errDesc = url.searchParams.get("error_description");
    if (err) {
      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=${encodeURIComponent(
          err
        )}&error_description=${encodeURIComponent(errDesc || "")}`
      );
    }

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";

    if (!code) {
      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=missing_code`
      );
    }

    // ✅ State check
    const cookieHeader = req.headers.get("cookie") || "";
    const stateCookie = parseCookieValue(cookieHeader, "oauth_state");

    if (!stateCookie || !state || stateCookie !== state) {
      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=invalid_state`
      );
    }

    // ⚠️ Tämän pitää täsmätä siihen callback URLiin jonka annoit Scalekitille/Googlelle
    const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/auth/oauth/callback`;

    const authResult: any = await (scalekit as any).authenticateWithCode(
      code,
      redirectUri
    );

    // console.log("[OAUTH CALLBACK RESULT]", JSON.stringify(authResult, null, 2));

    const accessToken = pick(authResult, [
      "accessToken",
      "access_token",
      "data.accessToken",
      "data.access_token",
      "tokens.accessToken",
    ]);

    const refreshToken = pick(authResult, [
      "refreshToken",
      "refresh_token",
      "data.refreshToken",
      "data.refresh_token",
      "tokens.refreshToken",
    ]);

    const idToken = pick(authResult, [
      "idToken",
      "id_token",
      "data.idToken",
      "data.id_token",
      "tokens.idToken",
    ]);

    const expiresIn = pick(authResult, [
      "expiresIn",
      "expires_in",
      "data.expiresIn",
      "data.expires_in",
      "tokens.expiresIn",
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
      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_failed`
      );
    }

    // ✅ Hae user DB:stä että saadaan organization_id middlewarelle
    const rows = await sql`
      select organization_id
      from "user"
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

    // ✅ Jos loginiin tultiin redirect-paramilla, käytä sitä
    const requestedRedirect = parseCookieValue(cookieHeader, "post_login_redirect");
    const safeRedirect =
      requestedRedirect && requestedRedirect.startsWith("/dashboard")
        ? requestedRedirect
        : "/dashboard";

    const res = NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}${safeRedirect}`
    );

    // Siivoa state-cookie
    res.cookies.set("oauth_state", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    // Siivoa redirect-cookie
    res.cookies.set("post_login_redirect", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });

    // ✅ Token-cookiet (LAX)
    res.cookies.set("accessToken", String(accessToken), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge:
        typeof expiresIn === "number" ? Math.max(60, Number(expiresIn) - 60) : 60 * 15,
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

    // ✅ Middlewaren vaatima session-cookie (LAX)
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
console.log("[OAUTH CALLBACK] email:", email);
console.log("[OAUTH CALLBACK] organizationId:", organizationId);
console.log("[OAUTH CALLBACK] safeRedirect:", safeRedirect);
console.log("[OAUTH CALLBACK] setting user_session cookie");

    return res;
  } catch (e: any) {
    console.error("[OAUTH CALLBACK ERROR]", e?.message || e);
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_callback_failed`
    );
  }
}