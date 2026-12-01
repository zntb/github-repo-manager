import { json, localRoute, readObject, RequestError } from "@/server/http";
import { startVaultSession, vaultEnvelope } from "@/server/vault";
import { cookieName, sessionMilliseconds, vaultSessions } from "@/server/vault/sessions";

export const GET = localRoute((request) => {
  const session = vaultSessions.get(request.cookies.get(cookieName)?.value);
  return json({ exists: Boolean(vaultEnvelope()), unlocked: Boolean(session), expires: session?.expires });
});

export const POST = localRoute(async (request) => {
  const { action, passphrase } = await readObject(request);
  const cookie = request.cookies.get(cookieName)?.value;
  const options = { httpOnly: true, sameSite: "strict", secure: false, path: "/" } as const;
  if (action === "lock") {
    vaultSessions.clear();
    const response = json({ exists: Boolean(vaultEnvelope()), unlocked: false });
    response.cookies.set(cookieName, "", { ...options, maxAge: 0 });
    return response;
  }
  if ((action !== "create" && action !== "unlock") ||
    typeof passphrase !== "string" || passphrase.length === 0 || Buffer.byteLength(passphrase) > 1024) {
    throw new RequestError(400, "Enter a valid passphrase.");
  }
  const { token, expires } = await startVaultSession(action, passphrase, cookie);
  const response = json({ exists: true, unlocked: true, expires });
  response.cookies.set(cookieName, token, { ...options, maxAge: sessionMilliseconds / 1000 });
  return response;
});
