import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";
import { checkRateLimit, getClientIpFromHeaders } from "@/lib/security/rate-limit";
import { z } from "zod";

export const runtime = "nodejs";

function pick(obj: any, paths: string[]) {
  for (const p of paths) {
    const v = p.split(".").reduce((acc, k) => (acc ? acc[k] : undefined), obj);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

const passwordlessSendSchema = z.object({
  email: z.string().trim().email(),
});

export async function POST(req: Request) {
  try {
    const rawBody = await req.json().catch(() => null);
    const parsed = passwordlessSendSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid email" }, { status: 400 });
    }
    const email = parsed.data.email;
    const ip = getClientIpFromHeaders(req.headers);
    const limiter = checkRateLimit({
      scope: "auth-passwordless-send",
      key: `${ip}:${email.toLowerCase()}`,
      limit: 5,
      windowMs: 60_000,
    });
    if (!limiter.ok) {
      return NextResponse.json(
        { error: "Too many requests" },
        {
          status: 429,
          headers: { "Retry-After": String(limiter.retryAfterSec) },
        }
      );
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const magiclinkAuthUri = new URL("/login", baseUrl).toString();

    const raw: any = await (scalekit as any).passwordless.sendPasswordlessEmail(email, {
      expiresIn: 300,
      magiclinkAuthUri,
      state: crypto.randomUUID(),
    });

    // ✅ tärkein: authRequestId eri poluissa eri SDK-versioissa
    const authRequestId = pick(raw, [
      "authRequestId",
      "data.authRequestId",
      "data.auth_request_id",
      "auth_request_id",
      "passwordless.authRequestId",
      "result.authRequestId",
    ]);

    const passwordlessType = pick(raw, [
      "passwordlessType",
      "data.passwordlessType",
      "data.passwordless_type",
      "type",
    ]);

    if (!authRequestId) {
      console.error("[PASSWORDLESS SEND] Missing authRequestId in provider response");
      return NextResponse.json(
        {
          error: "Send failed",
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      authRequestId,
      passwordlessType: passwordlessType || null,
    });
  } catch (err: any) {
    console.error("[PASSWORDLESS SEND ERROR]", err);
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}