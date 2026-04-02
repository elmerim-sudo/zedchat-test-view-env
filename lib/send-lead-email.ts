import nodemailer from "nodemailer";
import {
  buildChatLeadEmailBodies,
  type LeadEmailScheduling,
  type LeadEmailTranscriptLine,
} from "@/lib/build-chat-lead-email";
import { decryptSecret } from "@/lib/secret-crypto";
import { ensureAccountSmtpTable, getAccountSmtpConfig } from "@/lib/account-smtp";
import { ensureWorkspaceSmtpTable, getWorkspaceSmtpConfig } from "@/lib/workspace-smtp";

type SenderSource = "custom_smtp" | "workspace_smtp" | "zedchat_default";

export interface LeadEmailInput {
  lead: {
    id: string;
    chatbot_id: string;
    conversation_id: string;
    name?: string | null;
    email: string;
    note?: string | null;
    created_at?: string | null;
    lead_answers_json?: string | null;
    /** Optional DB snapshot; only `leadMagnet` may be read for rendering (no conversation summary). */
    lead_email_context_json?: string | null;
  };
  chatbot: {
    id: string;
    organization_id: string;
    workspace_name?: string | null;
    chatbot_name?: string | null;
    owner_email: string;
  };
  /** Resolved inbox for lead notifications (from chatbot sales profile lead_destination_email when set). */
  recipient_email: string;
  /** Dev-only tracing for recipient resolution. */
  recipient_resolution?: {
    sales_profile_lead_destination_email: string | null;
    raw_sales_profile_value: string | null;
    fallback_recipient: string;
    source: "chatbot_sales_profile" | "account_owner_fallback";
  };
  outcome?: {
    cta_label?: string | null;
    cta_url?: string | null;
    cta_type?: string | null;
    sales_outcome_mode?: string | null;
    lead_magnet?: string | null;
  } | null;
  /** Rich notification: transcript + scheduling (widget); retries may omit transcript. */
  notification?: {
    transcript?: LeadEmailTranscriptLine[];
    scheduling?: LeadEmailScheduling;
  } | null;
}

function sanitizeForEmail(value: unknown, maxLength: number) {
  const compact = String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r/g, " ")
    .trim();
  return compact.slice(0, maxLength);
}

function resolveDefaultSender() {
  const host = process.env.ZEDCHAT_SMTP_HOST || process.env.SMTP_HOST || "";
  const port = Number(process.env.ZEDCHAT_SMTP_PORT || process.env.SMTP_PORT || "587");
  const secure = String(process.env.ZEDCHAT_SMTP_SECURE || process.env.SMTP_SECURE || "false")
    .toLowerCase()
    .trim() === "true";
  const username =
    process.env.ZEDCHAT_SMTP_USERNAME || process.env.SMTP_USERNAME || process.env.SMTP_USER || "";
  const password =
    process.env.ZEDCHAT_SMTP_PASSWORD || process.env.SMTP_PASSWORD || process.env.SMTP_PASS || "";
  const fromEmail =
    process.env.ZEDCHAT_DEFAULT_FROM_EMAIL ||
    process.env.ZEDCHAT_SMTP_FROM_EMAIL ||
    "no-reply@zedchat.app";
  const fromName = process.env.ZEDCHAT_DEFAULT_FROM_NAME || "ZedChat";
  const replyTo = process.env.ZEDCHAT_DEFAULT_REPLY_TO || "";
  if (!host || !username || !password || !fromEmail) {
    throw new Error("ZedChat default SMTP is not configured");
  }
  return { host, port, secure, username, password, fromEmail, fromName, replyTo };
}

type ResolvedSenderConfig = {
  source: SenderSource;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  replyTo: string;
};

function resolveLeadMagnetForEmail(input: LeadEmailInput): string {
  const fromOutcome = sanitizeForEmail(input.outcome?.lead_magnet || "", 300);
  if (fromOutcome) return fromOutcome;
  const ctxRaw = String(input.lead.lead_email_context_json || "").trim();
  if (!ctxRaw) return "";
  try {
    const ctx = JSON.parse(ctxRaw) as { leadMagnet?: string };
    return sanitizeForEmail(ctx.leadMagnet || "", 300);
  } catch {
    return "";
  }
}

export async function sendLeadEmail(input: LeadEmailInput) {
  const sender = await resolveLeadSenderConfig(
    input.chatbot.organization_id,
    input.chatbot.owner_email
  );
  const transporter = createLeadTransporter(sender);

  const toAddress = sanitizeForEmail(input.recipient_email || input.chatbot.owner_email, 200);

  const leadMagnet = resolveLeadMagnetForEmail(input);
  const leadEmail = sanitizeForEmail(input.lead.email || "", 200);
  const rawName = String(input.lead.name || "").trim();
  const name = rawName ? sanitizeForEmail(rawName, 120) : "";
  const rawNote = String(input.lead.note || "").trim();
  const note = rawNote ? sanitizeForEmail(rawNote, 3000) : "";

  const chatbotDisplayName = sanitizeForEmail(input.chatbot.chatbot_name || "Chatbot", 120);
  const transcript = input.notification?.transcript?.length
    ? input.notification.transcript
    : [];
  const scheduling = input.notification?.scheduling || {};

  const bodies = buildChatLeadEmailBodies({
    chatbotName: chatbotDisplayName,
    conversationId: sanitizeForEmail(input.lead.conversation_id, 120),
    visitorEmail: leadEmail,
    scheduling: {
      location: scheduling.location ?? null,
      date: scheduling.date ?? null,
      time: scheduling.time ?? null,
    },
    leadAnswersJson: input.lead.lead_answers_json || null,
    leadMagnet: leadMagnet || null,
    note: note || null,
    transcript,
  });

  let textBody = bodies.text;
  if (name) {
    textBody = `${textBody}\n\nName: ${name}`;
  }

  const isDev = process.env.NODE_ENV !== "production";
  if (isDev) {
    console.info("[LEAD EMAIL] send_attempt", {
      chatbot_id: input.chatbot.id,
      organization_id: input.chatbot.organization_id,
      sender_source: sender.source,
      final_recipient_used: toAddress,
      recipient_resolution_source: input.recipient_resolution?.source ?? "unknown",
      subject: bodies.subject,
      transcript_lines: transcript.length,
      has_scheduling: Boolean(
        scheduling.location || scheduling.date || scheduling.time
      ),
    });
  }

  try {
    await transporter.sendMail({
      from: sender.fromName ? `"${sender.fromName}" <${sender.fromEmail}>` : sender.fromEmail,
      to: toAddress,
      replyTo: sender.replyTo || undefined,
      subject: bodies.subject,
      text: textBody,
      html: bodies.html,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error || "");
    console.error("[LEAD EMAIL] send_failed", {
      sender_source: sender.source,
      to: toAddress,
      reason: msg.slice(0, 500),
    });
    throw error;
  }

  if (isDev) {
    console.info("[LEAD EMAIL] send_success", {
      chatbot_id: input.chatbot.id,
      organization_id: input.chatbot.organization_id,
      final_recipient_used: toAddress,
      sender_source: sender.source,
    });
  }

  return {
    ok: true as const,
    source: sender.source,
  };
}

function workspaceSmtpIsComplete(ws: NonNullable<Awaited<ReturnType<typeof getWorkspaceSmtpConfig>>>) {
  return (
    Boolean(ws.smtp_use_custom_sender) &&
    Boolean(ws.smtp_enabled) &&
    Boolean(ws.smtp_host) &&
    Boolean(ws.smtp_port) &&
    Boolean(ws.smtp_username) &&
    Boolean(ws.smtp_password_encrypted) &&
    Boolean(ws.smtp_from_email)
  );
}

export async function resolveLeadSenderConfig(
  organizationId: string,
  accountEmail?: string | null
): Promise<ResolvedSenderConfig> {
  await ensureAccountSmtpTable();
  await ensureWorkspaceSmtpTable();
  const normalizedAccountEmail = String(accountEmail || "").trim().toLowerCase();
  const smtp = normalizedAccountEmail
    ? await getAccountSmtpConfig(normalizedAccountEmail)
    : null;

  const accountCustomEnabled =
    Boolean(smtp?.smtp_use_custom_sender) &&
    Boolean(smtp?.smtp_enabled) &&
    Boolean(smtp?.smtp_host) &&
    Boolean(smtp?.smtp_port) &&
    Boolean(smtp?.smtp_username) &&
    Boolean(smtp?.smtp_password_encrypted) &&
    Boolean(smtp?.smtp_from_email);

  if (accountCustomEnabled && smtp) {
    return {
      source: "custom_smtp",
      host: String(smtp.smtp_host || ""),
      port: Number(smtp.smtp_port || "587"),
      secure: Boolean(smtp.smtp_secure),
      username: String(smtp.smtp_username || ""),
      password: decryptSecret(String(smtp.smtp_password_encrypted || "")),
      fromEmail: String(smtp.smtp_from_email || ""),
      fromName: sanitizeForEmail(smtp.smtp_from_name || "ZedChat", 120),
      replyTo: String(smtp.smtp_reply_to || ""),
    };
  }

  const orgId = String(organizationId || "").trim();
  if (orgId) {
    const ws = await getWorkspaceSmtpConfig(orgId);
    if (ws && workspaceSmtpIsComplete(ws)) {
      return {
        source: "workspace_smtp",
        host: String(ws.smtp_host || ""),
        port: Number(ws.smtp_port || "587"),
        secure: Boolean(ws.smtp_secure),
        username: String(ws.smtp_username || ""),
        password: decryptSecret(String(ws.smtp_password_encrypted || "")),
        fromEmail: String(ws.smtp_from_email || ""),
        fromName: sanitizeForEmail(ws.smtp_from_name || "ZedChat", 120),
        replyTo: String(ws.smtp_reply_to || ""),
      };
    }
  }

  const sender = resolveDefaultSender();
  return { source: "zedchat_default", ...sender };
}

export function createLeadTransporter(sender: Omit<ResolvedSenderConfig, "source">) {
  return nodemailer.createTransport({
    host: sender.host,
    port: sender.port,
    secure: sender.secure,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
    auth: {
      user: sender.username,
      pass: sender.password,
    },
  });
}

async function verifyTransportWithTimeout(
  transporter: ReturnType<typeof nodemailer.createTransport>,
  timeoutMs = 12_000
) {
  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error("SMTP_VERIFY_TIMEOUT")), timeoutMs);
  });
  await Promise.race([transporter.verify(), timeoutPromise]);
}

export async function testLeadSenderConnection(organizationId: string) {
  const resolved = await resolveLeadSenderConfig(organizationId, null);
  const transporter = createLeadTransporter(resolved);
  console.info("[SMTP_TEST_VERIFY_BEGIN]", {
    source: resolved.source,
    host: resolved.host,
    port: resolved.port,
    secure: resolved.secure,
  });
  try {
    await verifyTransportWithTimeout(transporter);
    console.info("[SMTP_TEST_VERIFY_SUCCESS]", { source: resolved.source });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "Unknown error");
    console.error("[SMTP_TEST_VERIFY_ERROR]", { source: resolved.source, message: message.slice(0, 500) });
    throw error;
  } finally {
    const closeMaybe = (transporter as { close?: () => void }).close;
    if (typeof closeMaybe === "function") {
      try {
        closeMaybe.call(transporter);
      } catch {
        // noop
      }
    }
  }

  return {
    ok: true as const,
    source: resolved.source,
  };
}

export async function testLeadSenderConnectionForAccount(userEmail: string) {
  const resolved = await resolveLeadSenderConfig("", userEmail);
  const transporter = createLeadTransporter(resolved);
  console.info("[SMTP_TEST_VERIFY_BEGIN]", {
    source: resolved.source,
    host: resolved.host,
    port: resolved.port,
    secure: resolved.secure,
  });
  try {
    await verifyTransportWithTimeout(transporter);
    console.info("[SMTP_TEST_VERIFY_SUCCESS]", { source: resolved.source });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "Unknown error");
    console.error("[SMTP_TEST_VERIFY_ERROR]", { source: resolved.source, message: message.slice(0, 500) });
    throw error;
  } finally {
    const closeMaybe = (transporter as { close?: () => void }).close;
    if (typeof closeMaybe === "function") {
      try {
        closeMaybe.call(transporter);
      } catch {
        // noop
      }
    }
  }

  return {
    ok: true as const,
    source: resolved.source,
  };
}
