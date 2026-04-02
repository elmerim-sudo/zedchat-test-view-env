import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { neon } from "@neondatabase/serverless";

export const runtime = "nodejs";

const sql = neon(process.env.DATABASE_URL!);

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;

    if (!id) {
      return NextResponse.json({ error: "Missing source id" }, { status: 400 });
    }

    // ✅ Lue user_session-cookie (middleware käyttää tätä)
    const cookieStore = await cookies();
    const rawSession = cookieStore.get("user_session")?.value;

    if (!rawSession) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let session: any;
    try {
      session = JSON.parse(rawSession);
    } catch {
      return NextResponse.json({ error: "Invalid session cookie" }, { status: 401 });
    }

    const email = session?.email;
    const organizationId = session?.organization_id;
    if (!email || typeof email !== "string") {
      return NextResponse.json({ error: "Missing email in session" }, { status: 401 });
    }
    if (!organizationId || typeof organizationId !== "string") {
      return NextResponse.json(
        { error: "Missing organization_id in session" },
        { status: 401 }
      );
    }

    console.log("[DELETE SOURCE] id:", id);
    console.log("[DELETE SOURCE] email:", email);

    // ✅ OIKEA taulu + OIKEA sarake
    const deleted = await sql`
      DELETE FROM knowledge_source
      WHERE id = ${id}
        AND user_email = ${email}
        AND organization_id = ${organizationId}
      RETURNING id
    `;

    console.log("[DELETE SOURCE] deleted:", deleted);

    if (!deleted || deleted.length === 0) {
      return NextResponse.json(
        { error: "Source not found or no permission to delete" },
        { status: 404 }
      );
    }

    return NextResponse.json({ ok: true, id: deleted[0].id });
  } catch (err: any) {
    console.error("[DELETE SOURCE ERROR FULL]", err);

    return NextResponse.json(
      {
        error: "Delete failed on backend",
        message: err?.message || String(err),
        detail: err?.detail || null,
        code: err?.code || null,
        table: err?.table || null,
        column: err?.column || null,
      },
      { status: 500 }
    );
  }
}