import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { DatabaseStartupError } from "./db/startup-error";

export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly code?: "stale") { super(message); }
}

function localAddress() {
  return process.env.REPO_MANAGER_ORIGIN ?? `http://127.0.0.1:${process.env.PORT || 3000}`;
}

export function guardHost(request: Request, origin = localAddress()) {
  const expected = new URL(origin);
  if (expected.hostname !== "127.0.0.1" || expected.protocol !== "http:" ||
    request.headers.get("host") !== expected.host) {
    throw new RequestError(403, "Open Repository Manager from its local address and try again.");
  }
  return expected.origin;
}

export function guardRequest(request: Request, origin = localAddress()) {
  const expected = guardHost(request, origin);
  const supplied = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((supplied !== null && supplied !== expected) ||
    (site !== null && site !== "same-origin" && site !== "none") ||
    (request.method !== "GET" && supplied !== expected)) {
    throw new RequestError(403, "Open Repository Manager from its local address and try again.");
  }
}

export async function readObject(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" || !request.body) {
    throw new RequestError(415, "Send a JSON request.");
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let raw = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > 512 * 1024) {
        await reader.cancel();
        throw new RequestError(413, "The request is too large.");
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    const data: unknown = JSON.parse(raw + decoder.decode());
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RequestError) throw error;
  } finally {
    reader.releaseLock();
  }
  throw new RequestError(400, "The request contains invalid JSON.");
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function localRoute(action: (request: NextRequest) => Response | Promise<Response>) {
  return async (request: NextRequest) => {
    try {
      guardRequest(request);
      return await action(request);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message, code: error.code }, error.status);
      if (error instanceof DatabaseStartupError) return json({ error: `${error.message}. ${error.detail}` }, 503);
      return json({ error: "The local operation could not be completed." }, 500);
    }
  };
}
