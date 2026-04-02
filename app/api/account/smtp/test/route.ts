import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/isAuthorized";
import { testLeadSenderConnectionForAccount } from "@/lib/send-lead-email";

export async function POST() {
  console.info("[SMTP_TEST_START]");
  try {
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      const response = NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
      console.info("[SMTP_TEST_RESPONSE_SENT]", { status: 401 });
      return response;
    }

    const tested = await testLeadSenderConnectionForAccount(sessionUser.email);
    const response = NextResponse.json({
      ok: true,
      source: tested.source,
      message: "SMTP connection verified.",
    });
    console.info("[SMTP_TEST_RESPONSE_SENT]", { status: 200, source: tested.source });
    return response;
  } catch (error: any) {
    console.error("[SMTP_TEST_FAILED]", error);
    const response = NextResponse.json(
      {
        ok: false,
        error: "SMTP connection failed. Check credentials.",
      },
      { status: 400 }
    );
    console.info("[SMTP_TEST_RESPONSE_SENT]", { status: 400 });
    return response;
  }
}
