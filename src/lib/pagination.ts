export function readPage(value: unknown) {
  const page = (typeof value === "number" || (typeof value === "string" && /^\d+$/.test(value)))
    ? Number(value) : 1;
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function pageWindow(requested: number, total: number, size = 50) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(requested, pages);
  return { page, pages, offset: (page - 1) * size, size };
}
