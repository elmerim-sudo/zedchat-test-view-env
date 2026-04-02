/** Non-empty only if value is an absolute http(s) URL (widget + CTA safety). */
export function absoluteHttpUrl(value: string | null | undefined): string {
  const s = String(value || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

/**
 * Product/booking CTA: CSV / metadata often stores `www…` or `shop.com/path` without scheme.
 */
export function coerceHttpsUrlForWidgetCta(value: string | null | undefined): string {
  const s = String(value || "").trim();
  if (!s || /^https?:\/\//i.test(s)) return "";
  if (/^javascript:/i.test(s) || s.includes(" ") || s.includes("@")) return "";
  if (/^www\./i.test(s)) return `https://${s}`;
  if (s.startsWith("//") && /^\/\/[a-z0-9]/i.test(s)) return `https:${s}`;
  if (
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(?::\d+)?(\/[^\s]*)?$/i.test(
      s
    )
  ) {
    return `https://${s}`;
  }
  return "";
}

export function resolveWidgetCtaUrl(value: string | null | undefined): string {
  return absoluteHttpUrl(value) || coerceHttpsUrlForWidgetCta(value);
}

/** CSV cells often store `/path` — resolve against knowledge source `source_url` base. */
export function resolveWidgetCtaUrlWithCatalogBase(
  value: string | null | undefined,
  catalogBase: string | null | undefined
): string {
  const direct = resolveWidgetCtaUrl(value);
  if (direct) return direct;
  const v = String(value || "").trim();
  if (!v || /^javascript:/i.test(v) || /\s/.test(v) || v.includes("@")) return "";
  const baseAbs = resolveWidgetCtaUrl(String(catalogBase || "").trim());
  if (!baseAbs) return "";
  try {
    const merged = new URL(v, baseAbs).href;
    return resolveWidgetCtaUrl(merged) || merged;
  } catch {
    return "";
  }
}
