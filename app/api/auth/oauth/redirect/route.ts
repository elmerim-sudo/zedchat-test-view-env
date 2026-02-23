import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const provider = url.searchParams.get("provider") || "";

  const envUrl = process.env.SCALEKIT_ENVIRONMENT_URL;
  const clientId = process.env.SCALEKIT_CLIENT_ID;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;

  if (!provider) {
    return new NextResponse("Missing provider", { status: 400 });
  }
  if (!envUrl || !clientId || !appUrl) {
    return new NextResponse(
      `Missing env: SCALEKIT_ENVIRONMENT_URL=${!!envUrl} SCALEKIT_CLIENT_ID=${!!clientId} NEXT_PUBLIC_APP_URL=${!!appUrl}`,
      { status: 400 }
    );
  }

  const redirectUri = `${appUrl}/api/auth/oauth/callback`;

  const authorize = new URL("/oauth/authorize", envUrl);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("provider", provider);
  authorize.searchParams.set("scope", "openid email profile");

  // 🔥 Tämä näkyy server-logissa, varmistaa että se rakentaa oikein
  console.log("[OAUTH REDIRECT]", authorize.toString());

  return NextResponse.redirect(authorize.toString());
}