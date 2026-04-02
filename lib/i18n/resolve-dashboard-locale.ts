import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { isMissingDashboardLocaleColumnError } from "./dashboard-locale-db-errors";
import {
  DEFAULT_LOCALE,
  isDashboardLocale,
  LOCALE_COOKIE,
  type DashboardLocale,
} from "./config";

function localeFromAcceptLanguage(header: string): DashboardLocale {
  const parts = header
    .split(",")
    .map((p) => p.trim().split(";")[0]?.toLowerCase() ?? "");
  for (const p of parts) {
    if (p.startsWith("fi")) return "fi";
    if (p.startsWith("en")) return "en";
  }
  return DEFAULT_LOCALE;
}

async function fallbackLocaleFromCookieAndHeaders(): Promise<DashboardLocale> {
  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(LOCALE_COOKIE)?.value;
  if (isDashboardLocale(fromCookie)) {
    return fromCookie;
  }

  const h = await headers();
  const accept = h.get("accept-language") || "";
  return localeFromAcceptLanguage(accept);
}

/**
 * Resolution order:
 * 1. Logged-in user `user.dashboard_locale` (if set and query succeeds)
 * 2. Cookie `zed_locale`
 * 3. Accept-Language header
 * 4. Default `en`
 *
 * If the DB query fails (e.g. migration not applied), falls back to 2–4 without throwing.
 */
export async function resolveDashboardLocale(): Promise<DashboardLocale> {
  const session = await isAuthorized();
  if (session?.email) {
    try {
      const [row] = await db
        .select({ dashboard_locale: user.dashboard_locale })
        .from(user)
        .where(eq(user.email, session.email))
        .limit(1);
      if (isDashboardLocale(row?.dashboard_locale)) {
        return row.dashboard_locale;
      }
    } catch (error) {
      if (process.env.NODE_ENV !== "production") {
        const label = isMissingDashboardLocaleColumnError(error)
          ? "[i18n] dashboard_locale column missing, falling back to cookie/header locale"
          : "[i18n] dashboard_locale query failed, falling back to cookie/header locale";
        console.warn(label, error);
      }
    }
  }

  return fallbackLocaleFromCookieAndHeaders();
}
