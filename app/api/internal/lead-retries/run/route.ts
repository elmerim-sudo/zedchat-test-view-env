import { NextResponse } from "next/server";
import { processLeadRetries } from "@/lib/process-lead-retries";

function clean(value: unknown, maxLength: number) {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLength);
}

function normalizeHeaderValue(value: string | null) {
  return clean(value, 300);
}

export async function POST(req: Request) {
  try {
    const providedKey = normalizeHeaderValue(req.headers.get("x-internal-cron-key"));
    const expectedKey = clean(process.env.INTERNAL_CRON_KEY, 300);

    if (!expectedKey) {
      return NextResponse.json({ error: "Cron key is not configured" }, { status: 503 });
    }
    if (!providedKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (providedKey !== expectedKey) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const result = await processLeadRetries({
      triggerType: "cron",
      batchSize: 20,
    });

    return NextResponse.json({
      ok: true,
      processed: result.processed,
      succeeded: result.succeeded,
      failed: result.failed,
      skipped: result.skipped,
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        error: "Failed to process retries",
      },
      { status: 500 }
    );
  }
}
