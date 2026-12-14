import "server-only";
import { cookies } from "next/headers";
import { cookieName, vaultSessions } from "./sessions";

/** True when the request carries a live vault session. Reading it does not extend the idle timeout. */
export async function vaultIsUnlocked() {
  const token = (await cookies()).get(cookieName)?.value;
  return Boolean(vaultSessions.get(token));
}
