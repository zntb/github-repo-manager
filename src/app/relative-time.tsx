import { relativeTimeLabel } from "@/lib/relative-time";

const exactDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function RelativeTime({ value, fallback = "Unavailable" }: { value?: string | null; fallback?: string }) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  const exact = exactDate.format(date);
  return <time dateTime={value} title={exact}>{relativeTimeLabel(value) ?? exact}</time>;
}
