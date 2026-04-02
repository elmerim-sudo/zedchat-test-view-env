import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { chatBotMetadata, user } from "@/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { isAuthorized } from "@/lib/isAuthorized";
import {
  deleteBotAvatarFile,
  storeBotAvatarFile,
  validateBotAvatarFile,
} from "@/lib/bot-avatar-storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function resolveOrganizationId(currentUser: any) {
  if (currentUser?.organization_id) return String(currentUser.organization_id);
  if (!currentUser?.email) return null;

  const [dbUser] = await db
    .select({ organization_id: user.organization_id })
    .from(user)
    .where(eq(user.email, currentUser.email))
    .limit(1);

  return dbUser?.organization_id ?? null;
}

async function ensureBotAvatarColumns() {
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "bot_avatar_url" text;
  `);
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata" ADD COLUMN IF NOT EXISTS "bot_avatar_path" text;
  `);
}

export async function POST(req: Request) {
  try {
    await ensureBotAvatarColumns();
    const currentUser = await isAuthorized();
    if (!currentUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const organizationId = await resolveOrganizationId(currentUser);
    if (!organizationId) {
      return NextResponse.json(
        { error: "Missing organization_id in session/user." },
        { status: 400 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file" }, { status: 400 });
    }

    const validation = validateBotAvatarFile(file);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const [meta] = await db
      .select({
        id: chatBotMetadata.id,
        bot_avatar_path: chatBotMetadata.bot_avatar_path,
      })
      .from(chatBotMetadata)
      .where(
        and(
          eq(chatBotMetadata.user_email, currentUser.email),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .limit(1);

    if (!meta?.id) {
      return NextResponse.json(
        { error: "Chatbot metadata not found" },
        { status: 404 }
      );
    }

    const stored = await storeBotAvatarFile({
      file,
      organizationId,
      metadataId: meta.id,
    });

    const [updated] = await db
      .update(chatBotMetadata)
      .set({
        bot_avatar_url: stored.bot_avatar_url,
        bot_avatar_path: stored.bot_avatar_path,
      })
      .where(eq(chatBotMetadata.id, meta.id))
      .returning({
        id: chatBotMetadata.id,
        bot_avatar_url: chatBotMetadata.bot_avatar_url,
        bot_avatar_path: chatBotMetadata.bot_avatar_path,
      });

    if (meta.bot_avatar_path && meta.bot_avatar_path !== stored.bot_avatar_path) {
      await deleteBotAvatarFile(meta.bot_avatar_path);
    }

    return NextResponse.json(
      {
        success: true,
        id: updated?.id || meta.id,
        bot_avatar_url: updated?.bot_avatar_url || stored.bot_avatar_url,
        bot_avatar_path: updated?.bot_avatar_path || stored.bot_avatar_path,
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("[CHATBOT AVATAR UPLOAD ERROR]", error);
    return NextResponse.json(
      {
        error: "Failed to upload bot avatar",
        message: error?.message || "Unknown error",
      },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    await ensureBotAvatarColumns();
    const currentUser = await isAuthorized();
    if (!currentUser?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const organizationId = await resolveOrganizationId(currentUser);
    if (!organizationId) {
      return NextResponse.json(
        { error: "Missing organization_id in session/user." },
        { status: 400 }
      );
    }

    const [meta] = await db
      .select({
        id: chatBotMetadata.id,
        bot_avatar_path: chatBotMetadata.bot_avatar_path,
      })
      .from(chatBotMetadata)
      .where(
        and(
          eq(chatBotMetadata.user_email, currentUser.email),
          eq(chatBotMetadata.organization_id, organizationId)
        )
      )
      .limit(1);

    if (!meta?.id) {
      return NextResponse.json(
        { error: "Chatbot metadata not found" },
        { status: 404 }
      );
    }

    if (meta.bot_avatar_path) {
      await deleteBotAvatarFile(meta.bot_avatar_path);
    }

    await db
      .update(chatBotMetadata)
      .set({
        bot_avatar_url: null,
        bot_avatar_path: null,
      })
      .where(eq(chatBotMetadata.id, meta.id));

    return NextResponse.json(
      { success: true, bot_avatar_url: null, bot_avatar_path: null },
      { status: 200 }
    );
  } catch (error: any) {
    console.error("[CHATBOT AVATAR REMOVE ERROR]", error);
    return NextResponse.json(
      {
        error: "Failed to remove bot avatar",
        message: error?.message || "Unknown error",
      },
      { status: 500 }
    );
  }
}
