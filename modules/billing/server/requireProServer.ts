import { db } from "@/db/client";
import { user } from "@/db/schema";
import { isAuthorized } from "@/lib/isAuthorized";
import { eq } from "drizzle-orm";

export async function requireProServer() {
  const currentUser = await isAuthorized();

  if (!currentUser) {
    return { allowed: false };
  }

  const [existingUser] = await db
    .select()
    .from(user)
    .where(eq(user.email, currentUser.email!));

  if (!existingUser || existingUser.plan !== "pro") {
    return { allowed: false };
  }

  return { allowed: true };
}
