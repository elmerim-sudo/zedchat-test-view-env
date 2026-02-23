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

function makeOrganizationId() {
  return `org_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
}

function makeDisplayNameFromEmail(email: string) {
  const local = email.split("@")[0] || "Käyttäjä";
  return (
    local
      .replace(/[._-]+/g, " ")
      .trim()
      .slice(0, 60) || "Käyttäjä"
  );
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const code = String(body?.code || "").trim();
    const authRequestId = String(body?.authRequestId || "").trim();

    if (!code) {
      return NextResponse.json({ error: "Syötä kertakoodi." }, { status: 400 });
    }
    if (!authRequestId) {
      return NextResponse.json(
        { error: "Istunto puuttuu. Paina “Lähetä uudestaan” ja yritä uudelleen." },
        { status: 400 }
      );
    }

    // ✅ verify (voi onnistua vaikka tokenit eivät tulisi mukana)
    const raw: any = await (scalekit as any).passwordless.verifyPasswordlessEmail(
      { code },
      authRequestId
    );

    console.log("[PASSWORDLESS VERIFY RAW]", JSON.stringify(raw, null, 2));

    // ✅ poimi email useista mahdollisista kohdista
    const email = pick(raw, [
      "user.email",
      "user.profile.email",
      "profile.email",
      "data.user.email",
      "data.profile.email",
      "data.email",
      "email",
    ]);

    // ✅ tokenit ovat optional (EI pakollinen loginille)
    const accessToken = pick(raw, [
      "accessToken",
      "access_token",
      "data.accessToken",
      "data.access_token",
      "tokens.accessToken",
      "tokens.access_token",
      "auth.accessToken",
      "auth.access_token",
    ]);

    const refreshToken = pick(raw, [
      "refreshToken",
      "refresh_token",
      "data.refreshToken",
      "data.refresh_token",
      "tokens.refreshToken",
      "tokens.refresh_token",
      "auth.refreshToken",
      "auth.refresh_token",
    ]);

    const idToken = pick(raw, [
      "idToken",
      "id_token",
      "data.idToken",
      "data.id_token",
      "tokens.idToken",
      "tokens.id_token",
    ]);

    const expiresIn = pick(raw, [
      "expiresIn",
      "expires_in",
      "data.expiresIn",
      "data.expires_in",
      "tokens.expiresIn",
      "tokens.expires_in",
    ]);

    if (typeof email !== "string" || !email.includes("@")) {
      return NextResponse.json(
        {
          error: "Verify onnistui mutta email puuttuu Scalekit-responsesta",
          keys: Object.keys(raw || {}),
        },
        { status: 500 }
      );
    }

    // ✅ HAE käyttäjä -> jos ei löydy, LUO uusi automaattisesti
    const rows = await sql`
      select id, organization_id, email
      from "user"
      where email = ${email}
      limit 1
    `;

    let organizationId: string;

    if (!rows?.length) {
      organizationId = makeOrganizationId();

      await sql`
        insert into "user" (
          id,
          organization_id,
          name,
          email,
          created_at,
          plan
        )
        values (
          ${crypto.randomUUID()},
          ${organizationId},
          ${makeDisplayNameFromEmail(email)},
          ${email},
          now(),
          'free'
        )
      `;

      console.log("[PASSWORDLESS VERIFY] Created new user:", {
        email,
        organizationId,
      });
    } else {
      organizationId = (rows[0] as any).organization_id;

      if (!organizationId) {
        // varmistus vanhoille riveille joilta puuttuu org
        organizationId = makeOrganizationId();

        await sql`
          update "user"
          set organization_id = ${organizationId}
          where email = ${email}
        `;

        console.log("[PASSWORDLESS VERIFY] Backfilled organization_id:", {
          email,
          organizationId,
        });
      }
    }

    // ✅ Middlewarelle tärkein cookie
    const res = NextResponse.json({ ok: true });

    res.cookies.set(
      "user_session",
      JSON.stringify({ email, organization_id: organizationId }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax", // ✅ MUUTETTU (oli strict)
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      }
    );

    // ✅ optional token cookies (vain jos löytyvät)
    if (accessToken) {
      res.cookies.set("accessToken", String(accessToken), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax", // ✅ MUUTETTU
        path: "/",
        maxAge:
          typeof expiresIn === "number" ? Math.max(60, expiresIn - 60) : 60 * 15,
      });
    }

    if (refreshToken) {
      res.cookies.set("refreshToken", String(refreshToken), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax", // ✅ MUUTETTU
        path: "/auth/refresh",
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    if (idToken) {
      res.cookies.set("idToken", String(idToken), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax", // ✅ MUUTETTU
        path: "/",
        maxAge: 60 * 60 * 24,
      });
    }

    return res;
  } catch (err: any) {
    console.error("[PASSWORDLESS VERIFY ERROR]", err?.message || err, err?.stack);
    return NextResponse.json(
      { error: "Verify failed", message: err?.message || String(err) },
      { status: 500 }
    );
  }
}