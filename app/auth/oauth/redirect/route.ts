import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

function randomState() {
  return crypto.randomUUID().replace(/-/g, "");
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const provider = (url.searchParams.get("provider") || "").toLowerCase();

  if (!provider || !["google", "microsoft"].includes(provider)) {
    return NextResponse.redirect(`${process.env.NEXT_PUBLIC_APP_URL}/login?error=invalid_provider`);
  }

  const redirectParam = url.searchParams.get("redirect") || "/dashboard";
  const safeRedirect = redirectParam.startsWith("/dashboard") ? redirectParam : "/dashboard";

  const state = randomState();
  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/auth/oauth/callback`;

  // ⚠️ Tämä riippuu Scalekit SDK:stäsi. Jos sulla on eri method-nimi, pidä nykyinen mutta syötä state + redirectUri.
  const authUrl = await (scalekit as any).getAuthorizationUrl({
    provider,
    redirectUri,
    state,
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
}