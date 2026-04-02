/**
 * Detects Postgres/Drizzle errors when `dashboard_locale` (or expected column) is missing.
 * Used so dashboard layout can fall back to cookie / Accept-Language instead of crashing.
 */
export function isMissingDashboardLocaleColumnError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  if (!msg) return false;
  if (msg.includes("dashboard_locale")) return true;
  if (
    msg.includes("column") &&
    (msg.includes("does not exist") ||
      msg.includes("unknown column") ||
      msg.includes("undefinedcolumn"))
  ) {
    return true;
  }
  return false;
}
