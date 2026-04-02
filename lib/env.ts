import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  OPENAI_API_KEY: z.string().min(1, "OPENAI_API_KEY is required"),
  STRIPE_SECRET_KEY: z.string().min(1, "STRIPE_SECRET_KEY is required"),
  JWT_SECRET: z.string().min(1, "JWT_SECRET is required"),
  SMTP_PASSWORD: z.string().optional(),
  ZEDCHAT_SMTP_PASSWORD: z.string().optional(),
});

function smtpPasswordPresent(env: z.infer<typeof envSchema>): boolean {
  return Boolean(
    String(env.ZEDCHAT_SMTP_PASSWORD || "").trim() || String(env.SMTP_PASSWORD || "").trim()
  );
}

let cached: z.infer<typeof envSchema> | null = null;

export function getEnv() {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => i.message).join(", ")}`);
  }
  if (!smtpPasswordPresent(parsed.data)) {
    throw new Error("Invalid environment: SMTP password is required (SMTP_PASSWORD or ZEDCHAT_SMTP_PASSWORD).");
  }
  if (
    parsed.data.NODE_ENV === "production" &&
    parsed.data.STRIPE_SECRET_KEY.startsWith("sk_test_")
  ) {
    console.warn("[SECURITY WARNING] NODE_ENV=production but STRIPE_SECRET_KEY looks like a test key.");
  }
  cached = parsed.data;
  return cached;
}

export function assertEnv() {
  getEnv();
}

