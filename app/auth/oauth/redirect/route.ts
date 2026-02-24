import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function randomState() {
  return crypto.randomUUID();
}

function getCanonicalAppUrl() {
  const raw = process.env.NEXT_PUBLIC_APP_URL || "https://zedchat.app";
  return raw.replace(/\/$/, "");
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const provider = (url.searchParams.get("provider") || "").toLowerCase();

    if (!provider || !["google", "microsoft"].includes(provider)) {
      return NextResponse.redirect(
        `${getCanonicalAppUrl()}/login?error=invalid_provider`
      );
    }

    const envUrl = process.env.SCALEKIT_ENVIRONMENT_URL;
    const clientId = process.env.SCALEKIT_CLIENT_ID;

    if (!envUrl || !clientId) {
      return NextResponse.redirect(
        `${getCanonicalAppUrl()}/login?error=missing_scalekit_env`
      );
    }

    const appUrl = getCanonicalAppUrl();
    const redirectUri = `${appUrl}/auth/oauth/callback`;
    const state = randomState();

    // halutessa säilytä login -> dashboard subpath
    const redirectParam = url.searchParams.get("redirect") || "/dashboard";
    const safeRedirect = redirectParam.startsWith("/dashboard")
      ? redirectParam
      : "/dashboard";

    const authorize = new URL("/oauth/authorize", envUrl);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("client_id", clientId);
    authorize.searchParams.set("redirect_uri", redirectUri);
    authorize.searchParams.set("provider", provider);
    authorize.searchParams.set("scope", "openid email profile");
    authorize.searchParams.set("state", state);

    const res = NextResponse.redirect(authorize.toString());

    res.cookies.set("oauth_state", state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 10,
    });

    res.cookies.set("post_login_redirect", safeRedirect, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 10,
    });

    return res;
  } catch (e) {
    console.error("[OAUTH REDIRECT ERROR]", e);
    return NextResponse.redirect(
      `${getCanonicalAppUrl()}/login?error=oauth_redirect_failed`
    );
  }
}