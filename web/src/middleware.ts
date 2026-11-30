import { NextResponse, type NextRequest } from "next/server";

// API and sign-in calls are proxied to Django (see next.config.ts), so Django sees this proxy's
// address, shared by every visitor, instead of the visitor's own. This passes the visitor's
// address along with a secret Django also knows (PROXY_SHARED_SECRET), so Django can trust it
// for per-address sign-in limits. Anything a visitor sent in these headers is replaced.
const CLIENT_IP = "x-cv-client-ip";
const SECRET = "x-cv-proxy-secret";

function visitorAddress(request: NextRequest): string {
  // Vercel sets both itself (the visitor can't): x-real-ip is the connecting address, and the
  // first x-forwarded-for entry is the same.
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
}

export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP);
  headers.delete(SECRET);
  const secret = process.env.PROXY_SHARED_SECRET;
  const ip = visitorAddress(request);
  if (secret && ip) {
    headers.set(CLIENT_IP, ip);
    headers.set(SECRET, secret);
  }
  // The changed request headers go on to the rewrite's destination (Django).
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/api/:path*", "/_allauth/:path*"],
};
