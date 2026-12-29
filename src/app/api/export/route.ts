import { NextResponse } from "next/server";
import { filterCatalogue, readFilters } from "@/lib/catalogue";
import { loadCatalogue } from "@/server/catalogue";
import { catalogueCsv, catalogueExportPreview, catalogueExportRows, catalogueNoteCounts } from "@/server/catalogue-export";
import { database } from "@/server/db";
import { localRoute, RequestError } from "@/server/http";

function privacyFlag(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  if (values.length > 1 || (values.length && values[0] !== "true" && values[0] !== "false")) {
    throw new RequestError(400, "Choose a single true or false value for each export option.");
  }
  return values[0] === "true";
}

export const GET = localRoute((request) => {
  const search = request.nextUrl.searchParams;
  const params = Object.fromEntries(search);
  const options = {
    publicOnly: privacyFlag(search, "publicOnly"),
    excludePersonalTags: privacyFlag(search, "excludePersonalTags"),
  };
  const entries = filterCatalogue(loadCatalogue(), readFilters(params));
  if (params.preview !== undefined && params.preview !== catalogueExportPreview(entries).version) {
    throw new RequestError(409, "The catalogue changed. Review the export again.", "stale");
  }
  const rows = catalogueExportRows(entries, catalogueNoteCounts(database()), options);
  const stamp = new Date().toISOString().slice(0, 10);
  if (params.format === "json") {
    return NextResponse.json({ exportedAt: new Date().toISOString(), repositories: rows }, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="catalogue-${stamp}.json"`,
      },
    });
  }
  return new NextResponse(catalogueCsv(rows, options), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="catalogue-${stamp}.csv"`,
    },
  });
});
