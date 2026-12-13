import { NextResponse } from "next/server";
import { filterCatalogue, readFilters } from "@/lib/catalogue";
import { loadCatalogue } from "@/server/catalogue";
import { catalogueCsv, catalogueExportRows, catalogueNoteCounts } from "@/server/catalogue-export";
import { database } from "@/server/db";
import { localRoute } from "@/server/http";

export const GET = localRoute((request) => {
  const params = Object.fromEntries(request.nextUrl.searchParams);
  const entries = filterCatalogue(loadCatalogue(), readFilters(params));
  const rows = catalogueExportRows(entries, catalogueNoteCounts(database()));
  const stamp = new Date().toISOString().slice(0, 10);
  if (params.format === "json") {
    return NextResponse.json({ exportedAt: new Date().toISOString(), repositories: rows }, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="catalogue-${stamp}.json"`,
      },
    });
  }
  return new NextResponse(catalogueCsv(rows), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="catalogue-${stamp}.csv"`,
    },
  });
});
