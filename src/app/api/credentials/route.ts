import { json, localRoute, readObject } from "@/server/http";
import { connectCredential, credentialDtoList, manageCredential } from "@/server/github/credentials";

export const GET = localRoute(() => json(credentialDtoList()));
export const POST = localRoute(async (request) => {
  const fields = await readObject(request);
  return fields.action === undefined
    ? json(await connectCredential(request, fields), 201)
    : json(await manageCredential(request, fields));
});
