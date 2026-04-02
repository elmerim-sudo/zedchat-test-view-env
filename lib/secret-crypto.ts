import crypto from "crypto";

function resolveEncryptionSecret() {
  const value =
    process.env.SECRET_ENCRYPTION_KEY ||
    process.env.SMTP_ENCRYPTION_KEY ||
    process.env.JWT_SECRET;
  if (!value) {
    throw new Error("Missing SECRET_ENCRYPTION_KEY (or fallback secret)");
  }
  return value;
}

function deriveKey() {
  const secret = resolveEncryptionSecret();
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSecret(plainText: string) {
  const value = String(plainText || "");
  if (!value) return "";

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(cipherText: string) {
  const raw = String(cipherText || "");
  if (!raw) return "";
  const [ivBase64, tagBase64, payloadBase64] = raw.split(":");
  if (!ivBase64 || !tagBase64 || !payloadBase64) {
    throw new Error("Invalid encrypted secret format");
  }
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    deriveKey(),
    Buffer.from(ivBase64, "base64")
  );
  decipher.setAuthTag(Buffer.from(tagBase64, "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payloadBase64, "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
