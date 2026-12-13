import { NextResponse, type NextRequest } from "next/server";
import { guardHost } from "./server/http";

export function proxy(request: NextRequest) {
  try {
    const origin = guardHost(request);
    const connect = process.env.NODE_ENV === "development" ? ` 'self' ${origin.replace(/^http:/, "ws:")}` : " 'self'";
    const response = NextResponse.next();
    response.headers.set("Content-Security-Policy",
      `connect-src${connect}; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`);
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("X-Content-Type-Options", "nosniff");
    response.headers.set("Referrer-Policy", "no-referrer");
    if (request.nextUrl.pathname === "/vault" || request.nextUrl.pathname === "/connections") {
      response.headers.set("Cache-Control", "no-store");
    }
    return response;
  } catch {
    return new NextResponse("Open Repository Manager from its local address.", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
