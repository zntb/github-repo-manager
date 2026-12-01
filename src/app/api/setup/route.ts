import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";
import { actualEnvironmentValue, setupAction } from "@/server/setup";
import { requireVault } from "@/server/vault";

export const POST = localRoute(async (request) => {
  const fields = await readObject(request);
  if (fields.action === "readActual") {
    const session = requireVault(request);
    return json({ value: actualEnvironmentValue(database(), fields, session.key), expires: session.expires });
  }
  const key = fields.action === "saveActual" || fields.action === "removeActual" ? requireVault(request).key : undefined;
  return json(setupAction(database(), fields, key));
});
