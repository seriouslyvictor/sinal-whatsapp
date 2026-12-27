import { NextResponse, type NextRequest } from "next/server";

import { auth } from "@/auth";
import { decideAuthAction, LOGIN_PATH } from "@/lib/auth-routing";
import { IS_DEMO } from "@/lib/demo/config";

/** The demo has no accounts and no API: the browser answers /api/ itself (lib/demo). */
function demoGate(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (pathname === LOGIN_PATH) {
    const home = request.nextUrl.clone();
    home.pathname = "/";
    return NextResponse.redirect(home);
  }
  return NextResponse.next();
}

/**
 * The auth gate. Runs on every request matched below (Next.js 16 "proxy",
 * formerly middleware; nodejs runtime). Delegates the access-control decision
 * to `decideAuthAction` and turns it into a response.
 */
const authGate = auth((req) => {
  const { pathname } = req.nextUrl;
  const decision = decideAuthAction(pathname, Boolean(req.auth));

  switch (decision.type) {
    case "allow":
      return NextResponse.next();
    case "redirect-to-login": {
      const loginUrl = new URL(LOGIN_PATH, req.nextUrl.origin);
      loginUrl.searchParams.set("callbackUrl", pathname + req.nextUrl.search);
      return NextResponse.redirect(loginUrl);
    }
    case "redirect-to-home":
      return NextResponse.redirect(new URL("/", req.nextUrl.origin));
    case "reject-unauthorized":
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
});

export default IS_DEMO ? demoGate : authGate;

export const config = {
  // Run on every route except Next.js internals and static assets. The
  // fine-grained public/protected policy lives in `decideAuthAction`.
  //
  // The `.*\\..*` clause skips paths with a dot (static files), so `/api/`
  // is matched explicitly as well — otherwise an API route with a dot in a
  // segment (an email, a filename) would slip the gate entirely.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)",
    "/api/:path*",
  ],
};
