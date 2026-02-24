import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

function isMobile(userAgent: string | null) {
  if (!userAgent) return false;
  return /Android|iPhone|iPad|iPod|Opera Mini|IEMobile|WPDesktop/i.test(userAgent);
}

function getCanonicalHost() {
  try {
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://zedchat.app").replace(/\/$/, "");
    return new URL(appUrl).host;
  } catch {
    return "zedchat.app";
  }
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Skip näille
  if (
    pathname.startsWith("/api") ||
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/public")
  ) {
    return NextResponse.next();
  }

  // ✅ Canonical host redirect (tärkeä cookieille)
  const canonicalHost = getCanonicalHost();
  const currentHost = request.headers.get("host") || "";

  if (currentHost && currentHost !== canonicalHost) {
    const url = request.nextUrl.clone();
    url.host = canonicalHost;
    url.protocol = "https:";
    return NextResponse.redirect(url, 308);
  }

  const sessionCookie = request.cookies.get("user_session")?.value;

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
    } catch {
      console.error("[MIDDLEWARE] Invalid session cookie");
    }
  }

  // Debug (voi poistaa myöhemmin)
  console.log("[MIDDLEWARE] path:", pathname + search);
  console.log("[MIDDLEWARE] isAuthenticated:", isAuthenticated);

  // Mobile block dashboardille
  const userAgent = request.headers.get("user-agent");
  if (pathname.startsWith("/dashboard") && isMobile(userAgent)) {
    return NextResponse.redirect(new URL("/mobile-not-supported", request.url));
  }

  // Dashboard auth
  if (pathname.startsWith("/dashboard") && !isAuthenticated) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Login -> dashboard jos jo kirjautunut
  if ((pathname === "/" || pathname === "/login") && isAuthenticated) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/login", "/dashboard/:path*"],
};