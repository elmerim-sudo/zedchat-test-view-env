import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { teamMembers, workspaceSmtpSettings } from "@/db/schema";

export interface WorkspaceSmtpConfig {
  organization_id: string;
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

export function cleanText(value: unknown, maxLength: number) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export function normalizeSmtpPort(value: unknown) {
  const normalized = cleanText(value, 5);
  if (!normalized) return null;
  if (!/^\d{1,5}$/.test(normalized)) return null;
  const asNumber = Number(normalized);
  if (!Number.isFinite(asNumber) || asNumber < 1 || asNumber > 65535) return null;
  return String(asNumber);
}

export function normalizeBool(value: unknown, fallback = false) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const lower = value.trim().toLowerCase();
    if (lower === "true") return true;
    if (lower === "false") return false;
  }
  return fallback;
}

export async function ensureWorkspaceSmtpTable() {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "workspace_smtp_settings" (
      "organization_id" text PRIMARY KEY,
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

export async function hasSmtpAdminAccess(
  userEmail: string,
  organizationId: string
) {
  const [membership] = await db
    .select({
      role: teamMembers.role,
      status: teamMembers.status,
    })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.user_email, userEmail),
        eq(teamMembers.organization_id, organizationId)
      )
    )
    .limit(1);
  const status = String(membership?.status || "").toLowerCase();
  const role = String(membership?.role || "").toLowerCase();
  if (status !== "active") return false;
  return role === "owner" || role === "admin";
}

export async function getWorkspaceSmtpConfig(organizationId: string) {
  const [row] = await db
    .select({
      organization_id: workspaceSmtpSettings.organization_id,
      smtp_enabled: workspaceSmtpSettings.smtp_enabled,
      smtp_host: workspaceSmtpSettings.smtp_host,
      smtp_port: workspaceSmtpSettings.smtp_port,
      smtp_secure: workspaceSmtpSettings.smtp_secure,
      smtp_username: workspaceSmtpSettings.smtp_username,
      smtp_password_encrypted: workspaceSmtpSettings.smtp_password_encrypted,
      smtp_from_email: workspaceSmtpSettings.smtp_from_email,
      smtp_from_name: workspaceSmtpSettings.smtp_from_name,
      smtp_reply_to: workspaceSmtpSettings.smtp_reply_to,
      smtp_use_custom_sender: workspaceSmtpSettings.smtp_use_custom_sender,
      updated_by_email: workspaceSmtpSettings.updated_by_email,
    })
    .from(workspaceSmtpSettings)
    .where(eq(workspaceSmtpSettings.organization_id, organizationId))
    .limit(1);
  return (row ?? null) as WorkspaceSmtpConfig | null;
}
