"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function DatabaseFailure({ error, recoveryPage = false }: {
  error: { title: string; detail: string; path: string }; recoveryPage?: boolean;
}) {
  const router = useRouter();
  return <Alert variant="destructive">
    <AlertTitle>{recoveryPage ? <h2>{error.title}</h2> : <h1>{error.title}</h1>}</AlertTitle>
    <AlertDescription>
      <p>{error.detail}</p>
      <p>Database path <code>{error.path}</code></p>
      <div className="inline-actions">
        <Button type="button" variant="outline" onClick={() => router.refresh()}>Try again</Button>
        {!recoveryPage && <Link href="/recovery">Backup and recovery</Link>}
      </div>
    </AlertDescription>
  </Alert>;
}
