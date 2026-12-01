import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";
import { stackAction } from "@/server/stack";

export const POST = localRoute(async (request) => json(stackAction(database(), await readObject(request))));
