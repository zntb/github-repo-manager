"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { catalogueHref, personalTagLimit } from "@/lib/catalogue";
import { localApi } from "../../client-http";
import { PostForm } from "../../post-form";

export function PersonalTags({ id, tags }: { id: string; tags: string[] }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function mutate(action: "addTag" | "removeTag", tag: FormDataEntryValue | null, form?: HTMLFormElement) {
    setPending(true);
    setError("");
    try {
      await localApi("/api/catalogue", { action, repositoryId: id, tag });
      form?.reset();
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The personal tag could not be changed.");
    } finally { setPending(false); }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    void mutate("addTag", new FormData(form).get("tag"), form);
  }

  return <section className="panel" aria-labelledby="personal-tags-heading">
    <h2 id="personal-tags-heading">Personal tags</h2>
    {tags.length > 0 && <ul className="inline-actions">
      {tags.map(tag => <li key={tag}>
        <Badge variant="outline">
          <Link href={catalogueHref(new URLSearchParams({ tag }).toString())}>{tag}</Link>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove tag ${tag}`} disabled={pending}
            onClick={() => void mutate("removeTag", tag)}><X aria-hidden="true" /></Button>
        </Badge>
      </li>)}
    </ul>}
    <PostForm busy={pending} className="flex items-end gap-2" onSubmit={add}>
      <Field><FieldLabel htmlFor="personal-tag">Personal tag</FieldLabel>
        <Input id="personal-tag" name="tag" maxLength={personalTagLimit} required />
      </Field>
      <Button type="submit" variant="outline">Add tag</Button>
    </PostForm>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </section>;
}
