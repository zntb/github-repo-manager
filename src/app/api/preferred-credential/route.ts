import { database } from "@/server/db";
import { preferCredential } from "@/server/github/credentials";
import { json, localRoute, readObject, RequestError } from "@/server/http";

export const POST = localRoute(async (request) => {
  const { repositoryId, credentialId } = await readObject(request);
  if (typeof repositoryId !== "string" || typeof credentialId !== "string") throw new RequestError(400, "Select a repository and credential.");
  preferCredential(database(), repositoryId, credentialId);
  return json({ saved: true });
});
