/** Lightweight client-side check; not a full RFC parser. */
export function isValidEmailBasic(value: string): boolean {
  const s = String(value ?? "").trim();
  if (!s) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}
