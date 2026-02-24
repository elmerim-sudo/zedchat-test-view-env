// /app/auth/logout/route.ts
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getAppUrl(req: Request) {
  // Käytä enviä jos löytyy, muuten nykyistä hostia
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  if (envUrl) return envUrl;

  return new URL(req.url).origin;
}

export async function GET(req: Request) {
  const appUrl = getAppUrl(req);

  // ✅ AINA suoraan omaan login-sivuun (ei Scalekit hosted logoutia)
  const res = NextResponse.redirect(`${appUrl}/login`);

  const isProd = process.env.NODE_ENV === "production";

  // Helper cookieiden poistoon
  const killCookie = (name: string, path: string) => {
    res.cookies.set(name, "", {
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
      path,
      maxAge: 0,
    });
  };

  // ✅ Poista kaikki auth/session-cookiet
  killCookie("user_session", "/");      // middleware käyttää tätä
  killCookie("accessToken", "/");
  killCookie("idToken", "/");
  killCookie("pending_email", "/");
  killCookie("oauth_state", "/");
  killCookie("post_login_redirect", "/");

  // ✅ refreshToken voi olla eri pathilla
  killCookie("refreshToken", "/auth/refresh");
  // varmuudeksi myös root-pathilta jos joskus asetettu sinne
  killCookie("refreshToken", "/");

  return res;
}