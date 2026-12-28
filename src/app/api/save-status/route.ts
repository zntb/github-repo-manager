import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";
import { reconcileSave } from "@/server/save-operations";

export const POST = localRoute(async request => json(reconcileSave(database(), await readObject(request))));
