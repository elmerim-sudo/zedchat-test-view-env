export type DashboardLocale = "fi" | "en";

export const SUPPORTED_LOCALES: DashboardLocale[] = ["en", "fi"];

/** English-first product copy; Finnish is full parity in dictionaries. */
export const DEFAULT_LOCALE: DashboardLocale = "en";

export const LOCALE_COOKIE = "zed_locale";

export function isDashboardLocale(value: unknown): value is DashboardLocale {
  return value === "fi" || value === "en";
}
