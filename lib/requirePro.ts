import { db } from "../db";
import { user } from "../db/schema";
import { eq } from "drizzle-orm";

export async function requirePro(userEmail: string) {
  const result = await db
    .select()
    .from(user)
    .where(eq(user.email, userEmail))
    .limit(1);

  if (!result[0] || result[0].plan !== "pro") {
    throw new Error("Upgrade required");
  }

  return result[0];
}
