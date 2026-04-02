import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";
import { isDashboardLocale, LOCALE_COOKIE } from "@/lib/i18n/config";
import { neon } from "@neondatabase/serverless";
import { checkRateLimit, getClientIpFromHeaders } from "@/lib/security/rate-limit";
import { z } from "zod";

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
  const local = email.split("@")[0] || "User";
  return (
    local
      .replace(/[._-]+/g, " ")
      .trim()
      .slice(0, 60) || "User"
  );
}

const passwordlessVerifySchema = z.object({
  code: z.string().trim().min(1).max(64),
  authRequestId: z.string().trim().min(1).max(256),
  locale: z.string().trim().optional(),
});

export async function POST(req: Request) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = passwordlessVerifySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const code = parsed.data.code;
    const authRequestId = parsed.data.authRequestId;
    const requestedLocale = isDashboardLocale(parsed.data.locale) ? parsed.data.locale : null;
    const ip = getClientIpFromHeaders(req.headers);
    const limiter = checkRateLimit({
      scope: "auth-passwordless-verify",
      key: `${ip}:${authRequestId || "missing"}`,
      limit: 8,
      windowMs: 60_000,
    });
    if (!limiter.ok) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(limiter.retryAfterSec) } }
      );
    }

    if (!code) {
      return NextResponse.json({ error: "Enter the one-time code." }, { status: 400 });
    }
    if (!authRequestId) {
      return NextResponse.json(
        { error: "Session missing. Click 'Send again' and try again." },
        { status: 400 }
      );
    }

    // ✅ verify (voi onnistua vaikka tokenit eivät tulisi mukana)
    const raw: any = await (scalekit as any).passwordless.verifyPasswordlessEmail(
      { code },
      authRequestId
    );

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
          error: "Verify failed",
        },
        { status: 500 }
      );
    }

    await sql`
      ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "dashboard_locale" text;
    `;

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

    if (requestedLocale) {
      await sql`
        update "user"
        set dashboard_locale = ${requestedLocale}
        where email = ${email}
          and dashboard_locale is null
      `;
    }

    // ✅ Middlewarelle tärkein cookie
    const res = NextResponse.json({ ok: true });

    if (requestedLocale) {
      res.cookies.set(LOCALE_COOKIE, requestedLocale, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      });
    }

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
    console.error("[PASSWORDLESS VERIFY ERROR]", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}