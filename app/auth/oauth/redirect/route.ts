import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

function randomState() {
  return crypto.randomUUID().replace(/-/g, "");
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const provider = (url.searchParams.get("provider") || "").toLowerCase();

    if (!provider || !["google", "microsoft"].includes(provider)) {
      return NextResponse.redirect(
        `${process.env.NEXT_PUBLIC_APP_URL}/login?error=invalid_provider`
      );
    }

    const redirectParam = url.searchParams.get("redirect") || "/dashboard";
    const safeRedirect = redirectParam.startsWith("/dashboard")
      ? redirectParam
      : "/dashboard";

    const state = randomState();

    // ✅ Tämän pitää täsmätä callback-routeen 100 %
    const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/auth/oauth/callback`;

    // ✅ Jos haluat ohjata suoraan tiettyyn yhteyteen, käytä connectionId:tä
    // (Scalekit dashboardista connection ID)
    const googleConnectionId = process.env.SCALEKIT_GOOGLE_CONNECTION_ID;
    const microsoftConnectionId = process.env.SCALEKIT_MICROSOFT_CONNECTION_ID;

    const connectionId =
      provider === "google" ? googleConnectionId : microsoftConnectionId;

    // ✅ OIKEA kutsu: getAuthorizationUrl(redirectUri, options)
    const authUrl = await (scalekit as any).getAuthorizationUrl(redirectUri, {
      state,
      scopes: ["openid", "profile", "email", "offline_access"],
      ...(connectionId ? { connectionId } : {}),
    });

    const res = NextResponse.redirect(authUrl);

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
  } catch (err) {
    console.error("[OAUTH REDIRECT ERROR]", err);
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_APP_URL}/login?error=oauth_redirect_failed`
    );
  }
}