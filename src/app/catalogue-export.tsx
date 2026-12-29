"use client";

import { Dialog } from "@base-ui/react/dialog";
import { FileDown, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { catalogueExportPreview } from "@/server/catalogue-export";

export function CatalogueExport({ query, preview }: {
  query: string;
  preview: ReturnType<typeof catalogueExportPreview>;
}) {
  const router = useRouter();
  const [publicOnly, setPublicOnly] = useState(false);
  const [excludePersonalTags, setExcludePersonalTags] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const rows = publicOnly ? preview.publicCount : preview.total;

  async function download(format: "csv" | "json") {
    const params = new URLSearchParams(query);
    params.set("format", format);
    params.set("preview", preview.version);
    params.set("publicOnly", String(publicOnly));
    params.set("excludePersonalTags", String(excludePersonalTags));
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/export?${params}`, { signal: controller.signal });
      if (response.status === 409) {
        setError("The catalogue changed. Review the updated selection before downloading.");
        router.refresh();
        return;
      }
      if (!response.ok) throw new Error();
      const file = await response.blob();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? `catalogue.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      if (!controller.signal.aborted) setError("Could not download the catalogue. Try again.");
    } finally {
      if (request.current === controller) setPending(false);
    }
  }

  return <Dialog.Root onOpenChange={open => {
    if (!open) {
      request.current?.abort();
      setError("");
    }
  }}>
    <Dialog.Trigger render={<Button variant="outline" size="lg" />}>
      <FileDown data-icon="inline-start" />Export catalogue
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/10 backdrop-blur-xs" />
      <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid max-h-[90dvh] w-[min(26rem,92vw)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-xl bg-popover p-5 shadow-lg ring-1 ring-foreground/10">
        <div>
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="text-lg">Export catalogue</Dialog.Title>
            <Dialog.Close render={<Button variant="ghost" size="icon" aria-label="Close" />}><X /></Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-muted-foreground">
            {preview.total} {preview.total === 1 ? "repository matches" : "repositories match"} your filters across all pages.
          </Dialog.Description>
        </div>
        <fieldset className="grid" disabled={pending}>
          <legend className="sr-only">Export privacy</legend>
          <label className="inline-label"><input type="checkbox" checked={publicOnly}
            onChange={event => setPublicOnly(event.target.checked)} />Public repositories only</label>
          <label className="inline-label"><input type="checkbox" checked={excludePersonalTags}
            onChange={event => setExcludePersonalTags(event.target.checked)} />Exclude personal tags</label>
        </fieldset>
        <div role="status" aria-atomic="true" className="grid gap-1 rounded-lg bg-muted p-3 text-sm tabular-nums">
          <strong>{rows} {rows === 1 ? "row" : "rows"} in the file</strong>
          <p>{preview.publicCount} public · {publicOnly ? 0 : preview.privateCount} private · {publicOnly ? 0 : preview.internalCount} internal</p>
          <p>Personal tags {excludePersonalTags ? "excluded" : "included"}</p>
          {rows === 0 && <p>{preview.total ? "No public repositories match these filters." : "Change the catalogue filters to export repositories."}</p>}
        </div>
        <p className="text-sm text-muted-foreground">The file includes repository names, owners, stacks, favorites, sync details and note counts. Note text and setup values stay out of the file.</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <Button disabled={!rows || pending} onClick={() => void download("csv")}>Download CSV</Button>
          <Button variant="outline" disabled={!rows || pending} onClick={() => void download("json")}>Download JSON</Button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
