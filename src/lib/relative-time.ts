const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const month = 30 * day;
const year = 365 * day;

function ago(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** Short duration label for an estimate, such as "45 seconds" or "2 minutes". */
export function durationLabel(seconds: number) {
  const total = Math.max(1, Math.round(seconds));
  if (total < 60) return `${total} second${total === 1 ? "" : "s"}`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hour${hours === 1 ? "" : "s"}`;
}

/** Short relative label for a stored UTC timestamp, or null when the value is missing or unreadable. */
export function relativeTimeLabel(value: string | null | undefined, now = Date.now()): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const elapsed = Math.max(0, now - time);
  if (elapsed < minute) return "Just now";
  if (elapsed < hour) return ago(Math.floor(elapsed / minute), "minute");
  if (elapsed < day) return ago(Math.floor(elapsed / hour), "hour");
  if (elapsed < month) return ago(Math.floor(elapsed / day), "day");
  if (elapsed < year) return ago(Math.floor(elapsed / month), "month");
  return ago(Math.floor(elapsed / year), "year");
}
