import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

export async function GET(req: Request) {
  const url = new URL(req.url);

  const code = url.searchParams.get("code");
  const err = url.searchParams.get("error");
  const errDesc = url.searchParams.get("error_description");

  if (err) {
    return NextResponse.json(
      { error: err, error_description: errDesc || null },
      { status: 400 }
    );
  }

  if (!code) {
    return NextResponse.json(
      {
        error: "missing code",
        params: Object.fromEntries(url.searchParams.entries()),
      },
      { status: 400 }
    );
  }

  const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/oauth/callback`;

  const authResult: any = await (scalekit as any).authenticateWithCode(
    code,
    redirectUri
  );

  // DEBUG (jos tarvii):
  // console.log("[AUTH WITH CODE RESULT]", JSON.stringify(authResult, null, 2));

  const accessToken = authResult?.accessToken;
  const refreshToken = authResult?.refreshToken; // voi olla null joissain flowissa
  const idToken = authResult?.idToken;
  const expiresIn = authResult?.expiresIn;

  // ✅ Vain accessToken pakollinen
  if (!accessToken) {
    return NextResponse.json(
      { error: "Token exchange failed", keys: Object.keys(authResult || {}) },
      { status: 500 }
    );
  }

  const res = NextResponse.redirect(
    `${process.env.NEXT_PUBLIC_APP_URL}/dashboard`
  );

  res.cookies.set("accessToken", String(accessToken), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: typeof expiresIn === "number" ? Math.max(60, expiresIn - 60) : 60 * 15,
  });

  // ✅ Aseta refreshToken vain jos se on oikeasti olemassa
  if (refreshToken) {
    res.cookies.set("refreshToken", String(refreshToken), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/auth/refresh",
      maxAge: 60 * 60 * 24 * 30,
    });
  }

  if (idToken) {
    res.cookies.set("idToken", String(idToken), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
  }

  return res;
}