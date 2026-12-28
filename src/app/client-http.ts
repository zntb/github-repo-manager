export class LocalApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: "stale") { super(message); }
}

export async function localApi<T>(path: string, value?: unknown, signal?: AbortSignal): Promise<T> {
  const origin = globalThis.location.origin;
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith("/api/")) {
    throw new Error("The request must use the local API.");
  }
  const response = await fetch(url, {
    signal,
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    ...(value === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    }),
  });
  if (!response.ok) {
    const data: { error?: string; code?: "stale" } = await response.json().catch(() => ({}));
    throw new LocalApiError(response.status, data.error ?? "The request could not be completed.", data.code);
  }
  return response.json() as Promise<T>;
}
export const vaultChannelName = "repository-manager-vault";

