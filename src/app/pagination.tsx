import Link from "next/link";
import type { pageWindow } from "@/lib/pagination";
import { buttonVariants } from "@/components/ui/button-variants";

export function Pagination({ window, label, href }: {
  window: Pick<ReturnType<typeof pageWindow>, "page" | "pages">;
  label: string;
  href: (page: number) => string;
}) {
  const { page, pages } = window;
  if (pages <= 1) return null;
  const style = buttonVariants({ variant: "outline", size: "sm" });
  return <nav className="inline-actions my-3" aria-label={label}>
    {page > 1 && <Link className={style} href={href(page - 1)} rel="prev">Previous</Link>}
    <span>Page {page} of {pages}</span>
    {page < pages && <Link className={style} href={href(page + 1)} rel="next">Next</Link>}
  </nav>;
}
