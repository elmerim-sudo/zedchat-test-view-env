import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { workspaceSmtpSettings } from "@/db/schema";
import { ensureAccountSmtpTable, getAccountSmtpConfig } from "@/lib/account-smtp";
import { isAuthorized } from "@/lib/isAuthorized";
import { resolveActiveOrganizationContext } from "@/lib/organization-context";
import { isDashboardLocale, LOCALE_COOKIE } from "@/lib/i18n/config";

function hasDefaultSmtpConfigured() {
  const host = process.env.ZEDCHAT_SMTP_HOST || process.env.SMTP_HOST;
  const username =
    process.env.ZEDCHAT_SMTP_USERNAME || process.env.SMTP_USERNAME || process.env.SMTP_USER;
  const password =
    process.env.ZEDCHAT_SMTP_PASSWORD || process.env.SMTP_PASSWORD || process.env.SMTP_PASS;
  const fromEmail =
    process.env.ZEDCHAT_DEFAULT_FROM_EMAIL ||
    process.env.ZEDCHAT_SMTP_FROM_EMAIL ||
    "no-reply@zedchat.app";
  return Boolean(host && username && password && fromEmail);
}

function accountCustomSmtpComplete(row: NonNullable<Awaited<ReturnType<typeof getAccountSmtpConfig>>>) {
  return (
    Boolean(row.smtp_use_custom_sender) &&
    Boolean(row.smtp_enabled) &&
    Boolean(row.smtp_host) &&
    Boolean(row.smtp_port) &&
    Boolean(row.smtp_username) &&
    Boolean(row.smtp_password_encrypted) &&
    Boolean(row.smtp_from_email)
  );
}

export async function GET() {
  try {
    const cookieStore = await cookies();
    const rawLocale = cookieStore.get(LOCALE_COOKIE)?.value;
    const useFi =
      isDashboardLocale(rawLocale) && String(rawLocale).toLowerCase() === "fi";

    const sessionUser = await isAuthorized();
    if (!sessionUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const orgCtx = await resolveActiveOrganizationContext();
    const organizationId =
      orgCtx?.activeOrganizationId || (sessionUser.organization_id as string | undefined);
    if (!organizationId) {
      return NextResponse.json({ error: "Missing active workspace" }, { status: 400 });
    }

    await ensureAccountSmtpTable();
    const accountRow = await getAccountSmtpConfig(sessionUser.email);
    if (accountRow && accountCustomSmtpComplete(accountRow)) {
      return NextResponse.json({
        delivery_method: "account_smtp" as const,
        summary: useFi
          ? "Käytetään tilin SMTP-asetuksia (yleiset asetukset)"
          : "Using account SMTP (Global settings)",
        detail: useFi
          ? "Liidisähköpostit lähetetään kirjautumisesi yleisissä asetuksissa määritetyllä SMTP:llä."
          : "Lead emails use the SMTP configured under Global settings for your login.",
      });
    }

    const [smtpRow] = await db
      .select({
        smtp_enabled: workspaceSmtpSettings.smtp_enabled,
        smtp_use_custom_sender: workspaceSmtpSettings.smtp_use_custom_sender,
        smtp_host: workspaceSmtpSettings.smtp_host,
        smtp_port: workspaceSmtpSettings.smtp_port,
        smtp_username: workspaceSmtpSettings.smtp_username,
        smtp_password_encrypted: workspaceSmtpSettings.smtp_password_encrypted,
        smtp_from_email: workspaceSmtpSettings.smtp_from_email,
      })
      .from(workspaceSmtpSettings)
      .where(eq(workspaceSmtpSettings.organization_id, organizationId))
      .limit(1);

    const workspaceCustomConfigured =
      Boolean(smtpRow?.smtp_enabled) &&
      Boolean(smtpRow?.smtp_use_custom_sender) &&
      Boolean(smtpRow?.smtp_host) &&
      Boolean(smtpRow?.smtp_port) &&
      Boolean(smtpRow?.smtp_username) &&
      Boolean(smtpRow?.smtp_password_encrypted) &&
      Boolean(smtpRow?.smtp_from_email);

    if (workspaceCustomConfigured) {
      return NextResponse.json({
        delivery_method: "workspace_smtp" as const,
        summary: useFi ? "Käytetään työtilan SMTP-asetuksia" : "Using workspace SMTP",
        detail: useFi
          ? "Liidit lähetetään työtilasi sähköpostiasetuksilla."
          : "Lead notification emails are sent with your workspace mail settings.",
      });
    }

    if (hasDefaultSmtpConfigured()) {
      return NextResponse.json({
        delivery_method: "zedchat_default" as const,
        summary: useFi
          ? "Käytetään ZedChatin oletuslähettäjää"
          : "Using ZedChat default sender",
        detail: useFi
          ? "Liidit käyttävät palvelun oletuslähetysasetuksia."
          : "Lead notification emails use the platform default mail configuration.",
      });
    }
    return NextResponse.json({
      delivery_method: "none" as const,
      summary: useFi ? "Lähtevää sähköpostia ei ole määritetty" : "No outbound email configured",
      detail: useFi
        ? "Määritä SMTP yleisissä asetuksissa, jotta liidit voidaan toimittaa, tai ota yhteyttä tukeen, jos pakettiisi kuuluu hallittu toimitus."
        : "Configure SMTP under Global settings so lead emails can be delivered, or contact support if your plan includes managed delivery.",
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: "Failed to load lead delivery info",
        message: String((error as Error)?.message || "").slice(0, 300),
      },
      { status: 500 }
    );
  }
}
