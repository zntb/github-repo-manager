import { discoveryAction } from "@/server/github/imports";
import { json, localRoute, readObject } from "@/server/http";

export const POST = localRoute(async (request) => json(await discoveryAction(request, await readObject(request))));
