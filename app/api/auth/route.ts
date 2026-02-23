// app/api/auth/route.ts
import scalekit from "@/lib/scalekit"
import crypto from "crypto"
import { cookies } from "next/headers"
import { NextResponse } from "next/server"

export async function GET() {
  try {
    const state = crypto.randomBytes(16).toString("hex")

    // ✅ NEXT 15: cookies() on async
    const cookieStore = await cookies()

    cookieStore.set("sk_state", state, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: process.env.NODE_ENV === "production",
    })

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL
    if (!baseUrl) {
      throw new Error("NEXT_PUBLIC_APP_URL is not defined")
    }

    const redirectUri = `${baseUrl}/api/auth/callback`

    const authorizationUrl = scalekit.getAuthorizationUrl(redirectUri, {
      scopes: ["openid", "profile", "email", "offline_access"],
      state,
    })

    return NextResponse.redirect(
      new URL(authorizationUrl.toString())
    )
  } catch (error: any) {
    console.error("[LOGIN ERROR]", error)

    return NextResponse.json(
      { error: error?.message },
      { status: 500 }
    )
  }
}
