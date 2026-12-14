import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";
import { actualEnvironmentValue, setupAction } from "@/server/setup";
import { requireVault } from "@/server/vault";

export const POST = localRoute(async (request) => {
  const fields = await readObject(request);
  const session = requireVault(request);
  if (fields.action === "readActual") {
    return json({ value: actualEnvironmentValue(database(), fields, session.key), expires: session.expires });
  }
  return json(setupAction(database(), fields, session.key));
});
