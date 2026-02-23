// /app/auth/logout/route.ts
import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

export const runtime = "nodejs";

function getCookie(req: Request, name: string) {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[1]) : "";
}

export async function GET(req: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const postLogoutRedirect = new URL("/login", baseUrl);

  const idToken = getCookie(req, "idToken");

  // ✅ 1) Default: pelkkä paikallinen logout (toimii aina)
  let redirectTo = postLogoutRedirect.toString();

  // ✅ 2) (optional) Jos haluat myös Scalekit “global logout”
  // Tämä estää tilanteen, että Google/Scalekit muistaa session ja kirjautuu heti takaisin.
  if (idToken) {
    try {
      // jos sun sdk:ssa on getLogoutUrl (aiemmin käytit tätä)
      redirectTo = (scalekit as any).getLogoutUrl
        ? (scalekit as any).getLogoutUrl(idToken, postLogoutRedirect.toString())
        : postLogoutRedirect.toString();
    } catch {
      redirectTo = postLogoutRedirect.toString();
    }
  }

  const res = NextResponse.redirect(redirectTo);

  // 🔥 POISTA KAIKKI session-cookieet (tärkein: user_session)
  const kill = (name: string, path: string) =>
    res.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path,
      maxAge: 0,
    });

  kill("user_session", "/");          // middleware lukee tätä
  kill("accessToken", "/");           // scalekit access
  kill("idToken", "/");               // scalekit logout varten
  kill("pending_email", "/");         // jos jäi onboardingista
  kill("oauth_state", "/");           // state-cookie
  // jos sulla on refreshToken pathilla /auth/refresh
  res.cookies.set("refreshToken", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/auth/refresh",
    maxAge: 0,
  });

  return res;
}