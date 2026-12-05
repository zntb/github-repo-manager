"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { catalogueHref } from "@/lib/catalogue";
import { localApi } from "./client-http";
import { PostForm } from "./post-form";

export function SavedCatalogueViews({ views, query }: {
  views: Array<{ id: string; name: string; query: string }>;
  query: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function mutate(data: Record<string, unknown>, message: string, form?: HTMLFormElement) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await localApi("/api/catalogue", data);
      form?.reset();
      setNotice(message);
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The saved view could not be changed.");
    } finally { setPending(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void mutate({ action: "saveView", query, name: new FormData(form).get("name") }, "View saved.", form);
  }

  return <details className="panel mb-3">
    <summary className="cursor-pointer">Saved views</summary>
    {views.length > 0 && <ul className="record-list">
      {views.map(view => <li key={view.id}>
        <Link href={catalogueHref(view.query)}>{view.name}</Link>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove saved view ${view.name}`} disabled={pending}
          onClick={() => void mutate({ action: "removeView", viewId: view.id }, "View removed.")}>
          <Trash2 aria-hidden="true" />
        </Button>
      </li>)}
    </ul>}
    <PostForm busy={pending} className="flex items-end gap-2" onSubmit={save}>
      <Field><FieldLabel htmlFor="view-name">View name</FieldLabel>
        <Input id="view-name" name="name" required maxLength={80} />
      </Field>
      <Button type="submit" variant="outline">Save current view</Button>
    </PostForm>
    {notice && <p role="status">{notice}</p>}
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </details>;
}
