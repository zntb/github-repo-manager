"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function EditConflict({ saved, load, copyNote }: {
  saved?: ReactNode;
  load: () => void;
  copyNote?: boolean;
}) {
  const [compare, setCompare] = useState(false);
  return <Alert>
    <AlertDescription>
      <p>{saved ? "This entry changed in another tab." : "This entry was deleted in another tab."} Your draft is still open.</p>
      {saved && <p>Loading the latest version replaces your draft.</p>}
      {compare && <div className="my-2 rounded-md border p-3">
        <strong>Latest saved version</strong>
        {saved}
      </div>}
      <div className="inline-actions">
        {saved && <Button type="button" variant="outline" aria-expanded={compare} onClick={() => setCompare(!compare)}>
          {compare ? "Hide comparison" : "Compare changes"}
        </Button>}
        {copyNote && <Button type="submit" value="copy">Save as new note</Button>}
        {saved && <Button type="button" variant="outline" onClick={load}>Load latest</Button>}
      </div>
    </AlertDescription>
  </Alert>;
}
