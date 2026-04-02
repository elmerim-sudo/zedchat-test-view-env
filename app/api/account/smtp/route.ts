import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { accountSmtpSettings } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { encryptSecret } from "@/lib/secret-crypto";
import {
  cleanText,
  normalizeBool,
  normalizeSmtpPort,
} from "@/lib/workspace-smtp";
import { ensureAccountSmtpTable, getAccountSmtpConfig } from "@/lib/account-smtp";

function isValidEmail(value: string) {
  if (!value) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function GET() {
  try {
    await ensureAccountSmtpTable();
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const row = await getAccountSmtpConfig(sessionUser.email);
    return NextResponse.json({
      user_email: sessionUser.email,
      smtp_enabled: Boolean(row?.smtp_enabled),
      smtp_host: row?.smtp_host || "",
      smtp_port: row?.smtp_port || "",
      smtp_secure: Boolean(row?.smtp_secure),
      smtp_username: row?.smtp_username || "",
      smtp_from_email: row?.smtp_from_email || "",
      smtp_from_name: row?.smtp_from_name || "",
      smtp_reply_to: row?.smtp_reply_to || "",
      smtp_use_custom_sender: Boolean(row?.smtp_use_custom_sender),
      has_password: Boolean(row?.smtp_password_encrypted),
      updated_by_email: row?.updated_by_email || null,
    });
  } catch (error: any) {
    console.error("[ACCOUNT SMTP GET] failed", {
      message: error?.message || "Unknown error",
      code: error?.code || null,
    });
    return NextResponse.json(
      { error: "Failed to load account SMTP settings" },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  try {
    await ensureAccountSmtpTable();
    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const smtp_enabled = normalizeBool(body?.smtp_enabled, false);
    const smtp_use_custom_sender = normalizeBool(body?.smtp_use_custom_sender, false);
    const smtp_secure = normalizeBool(body?.smtp_secure, false);
    const smtp_host = cleanText(body?.smtp_host, 255);
    const smtp_port = normalizeSmtpPort(body?.smtp_port);
    const smtp_username = cleanText(body?.smtp_username, 255);
    const smtp_from_email = cleanText(body?.smtp_from_email, 255).toLowerCase();
    const smtp_from_name = cleanText(body?.smtp_from_name, 120);
    const smtp_reply_to = cleanText(body?.smtp_reply_to, 255).toLowerCase();
    const incomingPassword = cleanText(body?.smtp_password, 500);

    if (smtp_from_email && !isValidEmail(smtp_from_email)) {
      return NextResponse.json({ error: "Invalid from email" }, { status: 400 });
    }
    if (smtp_reply_to && !isValidEmail(smtp_reply_to)) {
      return NextResponse.json({ error: "Invalid reply-to email" }, { status: 400 });
    }

    const existing = await getAccountSmtpConfig(sessionUser.email);
    const smtp_password_encrypted = incomingPassword
      ? encryptSecret(incomingPassword)
      : existing?.smtp_password_encrypted || null;

    if (smtp_use_custom_sender && smtp_enabled) {
      if (!smtp_host || !smtp_port || !smtp_username || !smtp_from_email) {
        return NextResponse.json(
          { error: "Custom SMTP requires host, port, username and from email" },
          { status: 400 }
        );
      }
      if (!smtp_password_encrypted) {
        return NextResponse.json(
          { error: "Custom SMTP password is required" },
          { status: 400 }
        );
      }
    }

    const now = new Date().toISOString();
    await db
      .insert(accountSmtpSettings)
      .values({
        user_email: sessionUser.email,
        smtp_enabled,
        smtp_host: smtp_host || null,
        smtp_port: smtp_port || null,
        smtp_secure,
        smtp_username: smtp_username || null,
        smtp_password_encrypted: smtp_password_encrypted || null,
        smtp_from_email: smtp_from_email || null,
        smtp_from_name: smtp_from_name || null,
        smtp_reply_to: smtp_reply_to || null,
        smtp_use_custom_sender,
        updated_by_email: sessionUser.email,
        updated_at: now,
      })
      .onConflictDoUpdate({
        target: accountSmtpSettings.user_email,
        set: {
          smtp_enabled,
          smtp_host: smtp_host || null,
          smtp_port: smtp_port || null,
          smtp_secure,
          smtp_username: smtp_username || null,
          smtp_password_encrypted: smtp_password_encrypted || null,
          smtp_from_email: smtp_from_email || null,
          smtp_from_name: smtp_from_name || null,
          smtp_reply_to: smtp_reply_to || null,
          smtp_use_custom_sender,
          updated_by_email: sessionUser.email,
          updated_at: now,
        },
      });

    const [saved] = await db
      .select({
        user_email: accountSmtpSettings.user_email,
        smtp_enabled: accountSmtpSettings.smtp_enabled,
        smtp_host: accountSmtpSettings.smtp_host,
        smtp_port: accountSmtpSettings.smtp_port,
        smtp_secure: accountSmtpSettings.smtp_secure,
        smtp_username: accountSmtpSettings.smtp_username,
        smtp_from_email: accountSmtpSettings.smtp_from_email,
        smtp_from_name: accountSmtpSettings.smtp_from_name,
        smtp_reply_to: accountSmtpSettings.smtp_reply_to,
        smtp_use_custom_sender: accountSmtpSettings.smtp_use_custom_sender,
        updated_by_email: accountSmtpSettings.updated_by_email,
      })
      .from(accountSmtpSettings)
      .where(eq(accountSmtpSettings.user_email, sessionUser.email))
      .limit(1);

    return NextResponse.json({
      ...saved,
      has_password: Boolean(smtp_password_encrypted),
    });
  } catch (error: any) {
    console.error("[ACCOUNT SMTP PUT] failed", {
      message: error?.message || "Unknown error",
      code: error?.code || null,
    });
    return NextResponse.json(
      { error: "Failed to save account SMTP settings" },
      { status: 500 }
    );
  }
}
