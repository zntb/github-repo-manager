"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const local = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "long" });

export function LocalTime({ value }: { value: string | number }) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Unavailable";
  return <time dateTime={date.toISOString()}>{hydrated ? local.format(date) : date.toUTCString()}</time>;
}
