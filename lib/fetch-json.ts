export async function safeReadResponseJson<T = unknown>(
  response: Response,
  endpoint: string
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  raw: string;
  isJson: boolean;
  reason: "empty_body" | "non_json" | "invalid_json" | "ok";
}> {
  const status = response.status;
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();
  const trimmed = raw.trim();
  const isJson = contentType.toLowerCase().includes("application/json");

  if (!trimmed) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[SAFE JSON] Empty response body", {
        endpoint,
        status,
        contentType,
      });
    }
    return { ok: response.ok, status, data: null, raw, isJson, reason: "empty_body" };
  }

  if (!isJson) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[SAFE JSON] Non-JSON response body", {
        endpoint,
        status,
        contentType,
        raw: trimmed.slice(0, 500),
      });
    }
    return { ok: response.ok, status, data: null, raw, isJson, reason: "non_json" };
  }

  try {
    const data = JSON.parse(trimmed) as T;
    return { ok: response.ok, status, data, raw, isJson, reason: "ok" };
  } catch (error) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[SAFE JSON] Invalid JSON response body", {
        endpoint,
        status,
        contentType,
        raw: trimmed.slice(0, 500),
        error: (error as Error)?.message || error,
      });
    }
    return { ok: response.ok, status, data: null, raw, isJson, reason: "invalid_json" };
  }
}
