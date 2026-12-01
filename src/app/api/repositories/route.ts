import { database } from "@/server/db";
import { json, localRoute, readObject } from "@/server/http";
import { repositoryLocalAction } from "@/server/repository-local";

export const POST = localRoute(async (request) => json(repositoryLocalAction(database(), await readObject(request))));
