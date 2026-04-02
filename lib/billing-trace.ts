export function logBillingTrace(scope: string, payload: Record<string, unknown>) {
  if (process.env.NODE_ENV === "production") return;

  try {
    console.info(`[BILLING TRACE] ${scope} ${JSON.stringify(payload)}`);
  } catch {
    // Ignore non-serializable payloads in dev logging.
  }
}
