"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export default function PageError({ retry }: { retry: () => void }) {
  return <Alert variant="destructive">
    <AlertTitle><h1>This page could not load</h1></AlertTitle>
    <AlertDescription>
      <p>Try loading the page again or return to the catalogue.</p>
      <div className="inline-actions">
        <Button type="button" onClick={retry}>Try again</Button>
        <Link href="/">Return to catalogue</Link>
        <Link href="/recovery">Backup and recovery</Link>
      </div>
    </AlertDescription>
  </Alert>;
}
