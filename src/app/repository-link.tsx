"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

// Keep the catalogue form's order and empty fields, but never accept a destination URL.
const catalogueFields = new Set([
  "search", "account", "owner", "visibility", "stack", "tag", "sync", "access", "freshness",
  "view", "sort", "direction", "group", "favorites", "forked", "compact", "page", "report", "results",
]);

function useCatalogueParams() {
  const search = useSearchParams();
  const params = new URLSearchParams();
  for (const [key, value] of search) {
    if (catalogueFields.has(key)) params.append(key, value);
  }
  return { params, fromBulk: search.get("from") === "bulk" };
}

export function useCatalogueReturnHref() {
  const { params, fromBulk } = useCatalogueParams();
  return `/${params.size ? `?${params}` : ""}${fromBulk ? "#bulk-heading" : ""}`;
}

export function BackToCatalogue() {
  const href = useCatalogueReturnHref();
  return <Link href={href} className="mb-4 inline-flex items-center gap-2 text-sm font-medium">
    <ArrowLeft aria-hidden="true" size={16} />Back to catalogue
  </Link>;
}

export function RepositoryLink({ id, section, anchor, current, bulk, children }: {
  id: string;
  section?: "stack" | "notes" | "setup";
  anchor?: "repository-credentials" | "sync-heading";
  current?: boolean;
  bulk?: boolean;
  children: ReactNode;
}) {
  const { params, fromBulk } = useCatalogueParams();
  if (bulk || fromBulk) params.set("from", "bulk");
  if (section) params.set("section", section);
  const query = params.size ? `?${params}` : "";
  const href = `/repositories/${encodeURIComponent(id)}${query}${anchor ? `#${anchor}` : ""}`;
  return <Link href={href} aria-current={current ? "page" : undefined}>{children}</Link>;
}
