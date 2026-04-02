"use client";

import {
  DEFAULT_LOCALE,
  isDashboardLocale,
  LOCALE_COOKIE,
  type DashboardLocale,
} from "./config";

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${escaped}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/** For unauthenticated auth pages: cookie → navigator language → default. */
export function resolveClientAuthLocale(): DashboardLocale {
  const fromCookie = readCookie(LOCALE_COOKIE);
  if (isDashboardLocale(fromCookie)) return fromCookie;
  if (typeof navigator !== "undefined") {
    const lang = (navigator.language || "").toLowerCase();
    if (lang.startsWith("fi")) return "fi";
  }
  return DEFAULT_LOCALE;
}

export function persistClientLocaleCookie(locale: DashboardLocale) {
  if (typeof document === "undefined") return;
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
}
