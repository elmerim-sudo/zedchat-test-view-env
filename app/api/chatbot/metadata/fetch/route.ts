import { db } from "@/db/client";
import { chatBotMetadata, widgets } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const user = await isAuthorized();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [existingMetadata] = await db
      .select()
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.user_email, user.email));

    if (!existingMetadata) {
      const [newMetadata] = await db
        .insert(chatBotMetadata)
        .values({
          user_email: user.email!,
        })
        .returning();

      // Ensure a matching widgets row exists so embed config can localize.
      await db.insert(widgets).values({
        id: newMetadata.id,
        organization_id: user.organization_id!,
        name: "Chatbot",
        language: "fi",
      });

      return NextResponse.json(
        { ...newMetadata, language: "fi" },
        { status: 200 }
      );
    }

    // Backfill language if widgets row doesn't exist yet.
    const [widgetRow] = await db
      .select()
      .from(widgets)
      .where(eq(widgets.id, existingMetadata.id))
      .limit(1);

    if (!widgetRow) {
      await db.insert(widgets).values({
        id: existingMetadata.id,
        organization_id: user.organization_id!,
        name: "Chatbot",
        language: "fi",
      });
    }

    return NextResponse.json(
      {
        ...existingMetadata,
        language: widgetRow?.language ?? "fi",
      },
      { status: 200 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
