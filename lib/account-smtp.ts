import { eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { accountSmtpSettings } from "@/db/schema";

export interface AccountSmtpConfig {
  user_email: string;
  smtp_enabled: boolean;
  smtp_host: string | null;
  smtp_port: string | null;
  smtp_secure: boolean;
  smtp_username: string | null;
  smtp_password_encrypted: string | null;
  smtp_from_email: string | null;
  smtp_from_name: string | null;
  smtp_reply_to: string | null;
  smtp_use_custom_sender: boolean;
  updated_by_email: string | null;
}

export async function ensureAccountSmtpTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "account_smtp_settings" (
      "user_email" text PRIMARY KEY,
      "smtp_enabled" boolean NOT NULL DEFAULT false,
      "smtp_host" text,
      "smtp_port" text,
      "smtp_secure" boolean NOT NULL DEFAULT false,
      "smtp_username" text,
      "smtp_password_encrypted" text,
      "smtp_from_email" text,
      "smtp_from_name" text,
      "smtp_reply_to" text,
      "smtp_use_custom_sender" boolean NOT NULL DEFAULT false,
      "updated_by_email" text,
      "updated_at" text DEFAULT now(),
      "created_at" text DEFAULT now()
    );
  `);
}

export async function getAccountSmtpConfig(userEmail: string) {
  const [row] = await db
    .select({
      user_email: accountSmtpSettings.user_email,
      smtp_enabled: accountSmtpSettings.smtp_enabled,
      smtp_host: accountSmtpSettings.smtp_host,
      smtp_port: accountSmtpSettings.smtp_port,
      smtp_secure: accountSmtpSettings.smtp_secure,
      smtp_username: accountSmtpSettings.smtp_username,
      smtp_password_encrypted: accountSmtpSettings.smtp_password_encrypted,
      smtp_from_email: accountSmtpSettings.smtp_from_email,
      smtp_from_name: accountSmtpSettings.smtp_from_name,
      smtp_reply_to: accountSmtpSettings.smtp_reply_to,
      smtp_use_custom_sender: accountSmtpSettings.smtp_use_custom_sender,
      updated_by_email: accountSmtpSettings.updated_by_email,
    })
    .from(accountSmtpSettings)
    .where(eq(accountSmtpSettings.user_email, userEmail))
    .limit(1);
  return (row ?? null) as AccountSmtpConfig | null;
}
