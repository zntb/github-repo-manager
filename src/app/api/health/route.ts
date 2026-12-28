import packageInfo from "../../../../package.json";
import { openPageDatabase } from "@/server/db";
import { diagnosticSummary } from "@/server/db/diagnostics";
import { catalogueCheck } from "@/server/db/health";
import { json, localRoute } from "@/server/http";
import { vaultEnvelope } from "@/server/vault";
import { cookieName, vaultSessions } from "@/server/vault/sessions";

function databaseHealth(): { status: "ok" | "degraded" | "error"; detail?: string } {
  try {
    const { error } = openPageDatabase();
    if (error) return { status: "error", detail: error.title };
    const check = catalogueCheck();
    return check && !check.ok ? { status: "degraded", detail: check.detail } : { status: "ok" };
  } catch {
    return { status: "error", detail: "The catalogue could not be opened." };
  }
}

export const GET = localRoute((request) => {
  if (request.nextUrl.searchParams.get("view") === "diagnostics") {
    return json({ summary: diagnosticSummary() });
  }
  const database = databaseHealth();
  const vault = {
    initialized: database.status === "error" ? null : Boolean(vaultEnvelope()),
    unlocked: Boolean(vaultSessions.get(request.cookies.get(cookieName)?.value)),
  };
  const ok = database.status === "ok";
  return json({
    status: ok ? "ok" : "degraded",
    version: packageInfo.version,
    uptimeSeconds: Math.round(process.uptime()),
    database,
    vault,
  }, ok ? 200 : 503);
});
