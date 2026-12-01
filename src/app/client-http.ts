export async function localApi<T>(path: string, value?: unknown): Promise<T> {
  const response = await fetch(path, value === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
    cache: "no-store",
  });
  if (!response.ok) {
    const data: { error?: string } = await response.json().catch(() => ({}));
    throw new Error(data.error ?? "The request could not be completed.");
  }
  return response.json() as Promise<T>;
}
export const vaultChannelName = "repository-manager-vault";

