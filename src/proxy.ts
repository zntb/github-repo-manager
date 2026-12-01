import { NextResponse, type NextRequest } from "next/server";
import { guardHost } from "./server/http";

export function proxy(request: NextRequest) {
  try {
    guardHost(request);
    return NextResponse.next();
  } catch {
    return new NextResponse("Open Repository Manager from its local address.", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
