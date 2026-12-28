import { json, localRoute, readObject, RequestError } from "@/server/http";
import { changeVaultPassphrase, lockVault, startVaultSession, vaultEnvelope } from "@/server/vault";
import { cookieName, sessionMilliseconds, vaultSessions } from "@/server/vault/sessions";

export const GET = localRoute((request) => {
  const session = vaultSessions.get(request.cookies.get(cookieName)?.value);
  return json({ exists: Boolean(vaultEnvelope()), unlocked: Boolean(session), expires: session?.expires, now: Date.now() });
});

function validPassphrase(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 1024;
}

export const POST = localRoute(async (request) => {
  const { action, passphrase, nextPassphrase } = await readObject(request);
  const cookie = request.cookies.get(cookieName)?.value;
  const options = { httpOnly: true, sameSite: "strict", secure: false, path: "/" } as const;
  if (action === "lock") {
    lockVault();
    const response = json({ exists: Boolean(vaultEnvelope()), unlocked: false });
    response.cookies.set(cookieName, "", { ...options, maxAge: 0 });
    return response;
  }
  if (!validPassphrase(passphrase)) {
    throw new RequestError(400, "Enter a valid passphrase.");
  }
  if (action === "change" && !validPassphrase(nextPassphrase)) throw new RequestError(400, "Enter a valid new passphrase.");
  if (action !== "change" && action !== "create" && action !== "unlock") throw new RequestError(400, "Choose a vault action.");
  const { token, expires } = action === "change"
    ? await changeVaultPassphrase(request, passphrase, nextPassphrase as string)
    : await startVaultSession(action, passphrase, cookie);
  const response = json({ exists: true, unlocked: true, expires, now: Date.now() });
  response.cookies.set(cookieName, token, { ...options, maxAge: sessionMilliseconds / 1000 });
  return response;
});
