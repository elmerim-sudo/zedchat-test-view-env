import { NextResponse } from "next/server";
import { isAuthorized } from "@/lib/isAuthorized";
import { testLeadSenderConnectionForAccount } from "@/lib/send-lead-email";

export async function POST() {
  try {
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tested = await testLeadSenderConnectionForAccount(sessionUser.email);
    return NextResponse.json({
      ok: true,
      source: tested.source,
      message: "SMTP connection verified.",
    });
  } catch (error: any) {
    console.error("[WORKSPACE_SMTP_TEST_FAILED]", error);
    return NextResponse.json(
      {
        ok: false,
        error: "SMTP connection failed. Check credentials.",
      },
      { status: 400 }
    );
  }
}
