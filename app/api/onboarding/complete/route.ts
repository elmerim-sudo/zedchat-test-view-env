import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";

export const runtime = "edge"; // toimii varmasti Turbopackissa

const sql = neon(process.env.DATABASE_URL!);

function getCookie(req: Request, name: string) {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return match ? decodeURIComponent(match[1]) : "";
}

export async function POST(req: Request) {
  const pendingEmail = getCookie(req, "pending_email");

  if (!pendingEmail || !pendingEmail.includes("@")) {
    return NextResponse.json(
      { error: "Onboarding istunto puuttuu. Kirjaudu uudestaan." },
      { status: 401 }
    );
  }

  const rows = await sql`
    select organization_id, email
    from users
    where email = ${pendingEmail}
    limit 1
  `;

  if (!rows?.length) {
    return NextResponse.json(
      { error: "Käyttäjää ei löydy. Pyydä ylläpitoa lisäämään käyttäjä." },
      { status: 403 }
    );
  }

  const organizationId = (rows[0] as any).organization_id;

  if (!organizationId) {
    return NextResponse.json(
      { error: "Organisaatio puuttuu käyttäjältä. Pyydä ylläpitoa korjaamaan." },
      { status: 403 }
    );
  }

  const res = NextResponse.json({ ok: true });

  // ✅ middleware-kelpoinen cookie
  res.cookies.set(
    "user_session",
    JSON.stringify({ email: pendingEmail, organization_id: organizationId }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    }
  );

  // siivoa pending_email pois
  res.cookies.set("pending_email", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });

  return res;
}