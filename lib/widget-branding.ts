export const DEFAULT_BRANDING_ENABLED = true;
export const DEFAULT_BRANDING_TEXT = "Powered by ZedChat";
export const DEFAULT_BRANDING_URL = "https://zedchat.net";
export const DEFAULT_BRANDING_OPEN_IN_NEW_TAB = true;

export function sanitizeBrandingText(value: unknown): string {
  const raw = String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!raw) return DEFAULT_BRANDING_TEXT;
  return raw.slice(0, 80);
}

export function sanitizeBrandingUrl(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return DEFAULT_BRANDING_URL;

  try {
    const parsed = new URL(raw);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== "http:" && protocol !== "https:") {
      return DEFAULT_BRANDING_URL;
    }
    return parsed.toString();
  } catch {
    return DEFAULT_BRANDING_URL;
  }
}

export function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

export function normalizeBrandingFields(source: any) {
  return {
    branding_enabled: normalizeBoolean(
      source?.branding_enabled,
      DEFAULT_BRANDING_ENABLED
    ),
    branding_text: sanitizeBrandingText(source?.branding_text),
    branding_url: sanitizeBrandingUrl(source?.branding_url),
    branding_open_in_new_tab: normalizeBoolean(
      source?.branding_open_in_new_tab,
      DEFAULT_BRANDING_OPEN_IN_NEW_TAB
    ),
  };
}
