/**
 * Single source of truth for widget brand hex + derived launcher/embed styles.
 */

export const WIDGET_BRAND_FALLBACK_HEX = "#7a5af8";

export function normalizeWidgetBrandHex(hex: string | null | undefined): string {
  const h = String(hex ?? "").trim();
  if (!h) return WIDGET_BRAND_FALLBACK_HEX;
  if (/^#[0-9a-fA-F]{3}$/.test(h)) {
    const r = h[1],
      g = h[2],
      b = h[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(h)) return h;
  return WIDGET_BRAND_FALLBACK_HEX;
}

function clamp(n: number, min = 0, max = 255) {
  return Math.min(max, Math.max(min, n));
}

function hexToRgb(hex: string) {
  const h = normalizeWidgetBrandHex(hex).slice(1);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return { r, g, b };
}

function rgbToHex(r: number, g: number, b: number) {
  const to = (x: number) => clamp(Math.round(x)).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function lightenBrandHex(hex: string, amt: number) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, amt));
  return rgbToHex(r + (255 - r) * a, g + (255 - g) * a, b + (255 - b) * a);
}

export function brandHexToRgba(hex: string, alpha: number) {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${r},${g},${b},${a})`;
}

/** Closed launcher on host page (widget.js) — matches embed closed button treatment. */
export function hostLauncherStylesFromBrandHex(rawHex: string | null | undefined) {
  const primary = normalizeWidgetBrandHex(rawHex);
  const g2 = lightenBrandHex(primary, 0.12);
  return {
    brandColor: primary,
    launcher_background: `linear-gradient(135deg, ${primary}, ${g2})`,
    launcher_box_shadow: `0 14px 28px ${brandHexToRgba(primary, 0.28)}, 0 8px 20px rgba(0,0,0,.16), inset 0 1px 0 rgba(255,255,255,.28)`,
  };
}
