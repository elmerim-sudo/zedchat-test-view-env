import { cookies, headers } from "next/headers";
import {
  DEFAULT_LOCALE,
  isDashboardLocale,
  LOCALE_COOKIE,
  type DashboardLocale,
} from "./config";

type QueryLike = URLSearchParams | Record<string, string | string[] | undefined> | undefined;

function pickLangFromQuery(searchParams: QueryLike): DashboardLocale | null {
  if (!searchParams) return null;
  if (searchParams instanceof URLSearchParams) {
    const value = searchParams.get("lang");
    return isDashboardLocale(value) ? value : null;
  }

  const raw = searchParams.lang;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return isDashboardLocale(value) ? value : null;
}

function localeFromAcceptLanguage(headerValue: string): DashboardLocale {
  const parts = headerValue
    .split(",")
    .map((part) => part.trim().split(";")[0]?.toLowerCase() ?? "");

  for (const part of parts) {
    if (part.startsWith("fi")) return "fi";
    if (part.startsWith("en")) return "en";
  }

  return DEFAULT_LOCALE;
}

/**
 * Resolution order for unauthenticated auth pages:
 * 1. Explicit query param `lang`
 * 2. Cookie `zed_locale`
 * 3. `Accept-Language` header
 * 4. Default `en`
 */
export async function resolveAuthLocale(options?: {
  searchParams?: QueryLike;
}): Promise<DashboardLocale> {
  const fromQuery = pickLangFromQuery(options?.searchParams);
  if (fromQuery) return fromQuery;

  const cookieStore = await cookies();
  const fromCookie = cookieStore.get(LOCALE_COOKIE)?.value;
  if (isDashboardLocale(fromCookie)) return fromCookie;

  const headerStore = await headers();
  const acceptLanguage = headerStore.get("accept-language") || "";
  return localeFromAcceptLanguage(acceptLanguage);
}
