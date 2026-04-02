import { promises as fs } from "fs";
import path from "path";
import crypto from "crypto";

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const STORAGE_ROOT = path.join(process.cwd(), "public", "uploads");
const BOT_AVATAR_PREFIX = "bot-avatars";

export function validateBotAvatarFile(file: File) {
  if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return {
      ok: false,
      error: "Invalid file type. Allowed: png, jpg, jpeg, webp.",
    };
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      ok: false,
      error: "File too large. Max size is 2 MB.",
    };
  }

  return { ok: true };
}

function getExtensionFromMimeType(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized === "image/png") return "png";
  if (normalized === "image/webp") return "webp";
  return "jpg";
}

function sanitizeSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "default";
}

export async function storeBotAvatarFile(params: {
  file: File;
  organizationId: string;
  metadataId: string;
}) {
  const { file, organizationId, metadataId } = params;
  const ext = getExtensionFromMimeType(file.type);
  const orgSegment = sanitizeSegment(organizationId);
  const metadataSegment = sanitizeSegment(metadataId);
  const fileName = `${metadataSegment}-${Date.now()}-${crypto
    .randomBytes(8)
    .toString("hex")}.${ext}`;
  const relativePath = `${BOT_AVATAR_PREFIX}/${orgSegment}/${fileName}`;
  const absolutePath = path.join(STORAGE_ROOT, relativePath);

  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  const buffer = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(absolutePath, buffer);

  return {
    bot_avatar_path: relativePath,
    bot_avatar_url: `/uploads/${relativePath}`,
  };
}

function isSafeBotAvatarPath(relativePath: string | null | undefined) {
  if (!relativePath) return false;
  if (!relativePath.startsWith(`${BOT_AVATAR_PREFIX}/`)) return false;
  if (relativePath.includes("..")) return false;
  return true;
}

export async function deleteBotAvatarFile(relativePath: string | null | undefined) {
  if (!isSafeBotAvatarPath(relativePath)) return;
  const safePath = relativePath as string;
  const absolutePath = path.join(STORAGE_ROOT, safePath);
  try {
    await fs.unlink(absolutePath);
  } catch {
    // Ignore missing files.
  }
}

export const BOT_AVATAR_STORAGE_PREFIX = BOT_AVATAR_PREFIX;
