// middleware.ts
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

function isMobile(userAgent: string | null) {
  if (!userAgent) return false;

  return /Android|iPhone|iPad|iPod|Opera Mini|IEMobile|WPDesktop/i.test(
    userAgent
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // 🔥 ÄLÄ IKINÄ SUORITA MIDDLEWAREA NÄILLE
  if (
    pathname.startsWith("/api") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/public")
  ) {
    return NextResponse.next();
  }

  const sessionCookie = request.cookies.get("user_session")?.value;

  // ✅ DEBUG LOGIT (funktion SISÄÄN)
  console.log("[MIDDLEWARE] path:", pathname);
  console.log("[MIDDLEWARE] has user_session:", !!sessionCookie);
  console.log("[MIDDLEWARE] user_session raw:", sessionCookie);

  let isAuthenticated = false;

  if (sessionCookie) {
    try {
      const session = JSON.parse(sessionCookie);

      if (
        typeof session?.email === "string" &&
        typeof session?.organization_id === "string" &&
        session.email.includes("@")
      ) {
        isAuthenticated = true;
      }

      console.log("[MIDDLEWARE] parsed session:", session);
      console.log("[MIDDLEWARE] isAuthenticated:", isAuthenticated);
    } catch {
      console.error("[MIDDLEWARE] Invalid session cookie");
    }
  }

  /* ==========================================
     📱 MOBILE BLOCK FOR DASHBOARD
  ========================================== */

  const userAgent = request.headers.get("user-agent");

  if (pathname.startsWith("/dashboard") && isMobile(userAgent)) {
    return NextResponse.redirect(new URL("/mobile-not-supported", request.url));
  }

  /* ==========================================
     🔒 DASHBOARD AUTH PROTECTION
  ========================================== */

  if (pathname.startsWith("/dashboard")) {
    if (!isAuthenticated) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("redirect", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  /* ==========================================
     🔁 REDIRECT AUTH USERS FROM LOGIN
  ========================================== */

  if ((pathname === "/" || pathname === "/login") && isAuthenticated) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/login", "/dashboard/:path*"],
};