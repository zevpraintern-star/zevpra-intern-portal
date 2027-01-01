import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Apply a fresh nonce to every document request. Next.js uses the nonce from
 * the request headers for its own inline bootstrap scripts during rendering.
 */
export function middleware(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Do not upgrade local HTTP dev-server assets to HTTPS. When this directive
    // is sent from http://localhost, the browser refuses to load the Next.js
    // client bundles, leaving motion components stuck in their server-rendered
    // initial state. Production is expected to run behind HTTPS.
    ...(isProduction ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  // Next.js reads the request CSP while rendering and uses its nonce for the
  // framework scripts and React Flight bootstrap scripts it emits. Setting the
  // policy only on the response leaves those scripts without a nonce in the
  // production HTML, so strict-dynamic blocks hydration across every route.
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
