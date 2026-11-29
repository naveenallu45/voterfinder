import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";

const SESSION_COOKIE = "vf_session";

const PUBLIC_PATHS = [
  "/login",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
];

function isPublic(pathname: string): boolean {
  if (PUBLIC_PATHS.includes(pathname)) return true;
  if (pathname.startsWith("/_next")) return true;
  if (pathname === "/favicon.ico") return true;

  // Voter Finder + Photo Search — no login required
  if (pathname === "/" || pathname.startsWith("/voters/")) return true;
  if (pathname === "/photo-search") return true;
  if (pathname === "/api/voters" || pathname.startsWith("/api/voters/")) return true;
  if (pathname === "/api/wards") return true;
  if (pathname === "/api/photo-search") return true;
  // Photos on voter cards / profiles / search captures
  if (pathname.startsWith("/api/images/voters/")) return true;
  if (pathname.startsWith("/api/images/temp/search/")) return true;

  return false;
}

async function hasValidSession(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return false;
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(secret));
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublic(pathname)) {
    if (pathname === "/login" && (await hasValidSession(request))) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  const authed = await hasValidSession(request);
  if (!authed) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401 }
      );
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // Skip middleware for large PDF uploads so the body is not cloned/truncated.
  // Auth for /api/import is enforced inside the route handler.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|api/import$).*)",
  ],
};
