"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { localApi } from "./client-http";

export function FavoriteToggle({ id, name, favorite }: { id: string; name: string; favorite: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    setPending(true);
    setError("");
    try {
      await localApi("/api/catalogue", { action: "favorite", repositoryId: id, favorite: !favorite });
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "The favorite could not be saved.");
    } finally { setPending(false); }
  }

  return <div>
    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Favorite ${name}`}
      aria-pressed={favorite} disabled={pending} onClick={() => void toggle()}>
      <Star aria-hidden="true" fill={favorite ? "currentColor" : "none"} />
    </Button>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
  </div>;
}
