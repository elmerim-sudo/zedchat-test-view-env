export type DeliveryFailureKind = "transient" | "permanent" | "unknown";

export function computeNextRetryAt(retryCount: number): string | null {
  const attempt = Math.max(0, Number(retryCount || 0));
  let delayMs: number | null = null;
  if (attempt === 0) delayMs = 5 * 60 * 1000;
  else if (attempt === 1) delayMs = 30 * 60 * 1000;
  else if (attempt === 2) delayMs = 3 * 60 * 60 * 1000;
  if (!delayMs) return null;
  return new Date(Date.now() + delayMs).toISOString();
}

export function classifyDeliveryFailure(error: unknown): {
  kind: DeliveryFailureKind;
  code: string | null;
  detail: string;
} {
  const detail = String((error as any)?.message || "Delivery failed")
    .trim()
    .slice(0, 600);
  const lower = detail.toLowerCase();
  const code = String((error as any)?.code || "").trim() || null;

  const transientHints = [
    "timeout",
    "timed out",
    "econnrefused",
    "network",
    "temporar",
    "try again",
    "421",
    "450",
    "451",
    "452",
    "too many connections",
  ];
  if (transientHints.some((hint) => lower.includes(hint))) {
    return { kind: "transient", code, detail };
  }

  const permanentHints = [
    "invalid recipient",
    "bad recipient",
    "bad address",
    "mailbox unavailable",
    "user unknown",
    "no such user",
    "5.1.1",
    "550",
    "553",
    "554",
    "invalid email",
    "authentication failed",
    "auth failed",
    "535",
    "sender rejected",
  ];
  if (permanentHints.some((hint) => lower.includes(hint))) {
    return { kind: "permanent", code, detail };
  }

  return { kind: "unknown", code, detail };
}

export function shouldRetryLead(params: {
  retryCount: number;
  maxRetryCount: number;
  failureKind: DeliveryFailureKind;
}) {
  const retryCount = Math.max(0, Number(params.retryCount || 0));
  const maxRetryCount = Math.max(0, Number(params.maxRetryCount || 0));
  if (params.failureKind === "permanent") return false;
  return retryCount < maxRetryCount;
}
