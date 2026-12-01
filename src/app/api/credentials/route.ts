import { json, localRoute, readObject } from "@/server/http";
import { connectCredential, credentialDtoList } from "@/server/github/credentials";

export const GET = localRoute(() => json(credentialDtoList()));
export const POST = localRoute(async (request) => json(await connectCredential(request, await readObject(request)), 201));
