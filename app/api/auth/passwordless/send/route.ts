import { NextResponse } from "next/server";
import { scalekit } from "@/lib/scalekit";

export const runtime = "nodejs";

function pick(obj: any, paths: string[]) {
  for (const p of paths) {
    const v = p.split(".").reduce((acc, k) => (acc ? acc[k] : undefined), obj);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email || "").trim();

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Virheellinen sähköposti" }, { status: 400 });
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
      console.log("[PASSWORDLESS SEND RAW]", JSON.stringify(raw, null, 2));
      return NextResponse.json(
        {
          error: "authRequestId puuttuu Scalekit vastauksesta",
          keys: Object.keys(raw || {}),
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
    console.error("[PASSWORDLESS SEND ERROR]", err?.message || err, err?.stack);
    return NextResponse.json(
      { error: "Send failed", message: err?.message || String(err) },
      { status: 500 }
    );
  }
}