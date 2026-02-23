import { NextResponse } from "next/server";

export const runtime = "nodejs";

function randomState() {
  return crypto.randomUUID();
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const provider = url.searchParams.get("provider");
  if (!provider) return new NextResponse("Missing provider", { status: 400 });

  const envUrl = process.env.SCALEKIT_ENVIRONMENT_URL!;
  const clientId = process.env.SCALEKIT_CLIENT_ID!;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL!;

  const redirectUri = `${appUrl}/auth/oauth/callback`;

  const state = randomState();

  const authorize = new URL("/oauth/authorize", envUrl);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("provider", provider);
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", state);

  const res = NextResponse.redirect(authorize.toString());

  // ✅ state talteen (httpOnly)
  res.cookies.set("oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 10,
  });

  return res;
}