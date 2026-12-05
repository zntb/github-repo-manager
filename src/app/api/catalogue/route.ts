import { organizeCatalogue } from "@/server/catalogue-organization";
import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";

export const POST = localRoute(async request => json(organizeCatalogue(database(), await readObject(request))));
