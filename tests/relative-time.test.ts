import { expect, test } from "vitest";
import { durationLabel, relativeTimeLabel } from "../src/lib/relative-time";

const now = Date.parse("2026-12-14T12:00:00.000Z");

test("labels a sync attempt with the largest whole unit", () => {
  expect(relativeTimeLabel("2026-12-14T11:59:30.000Z", now)).toBe("Just now");
  expect(relativeTimeLabel("2026-12-14T11:59:00.000Z", now)).toBe("1 minute ago");
  expect(relativeTimeLabel("2026-12-14T11:58:00.000Z", now)).toBe("2 minutes ago");
  expect(relativeTimeLabel("2026-12-14T11:00:00.000Z", now)).toBe("1 hour ago");
  expect(relativeTimeLabel("2026-12-14T10:00:00.000Z", now)).toBe("2 hours ago");
  expect(relativeTimeLabel("2026-12-13T12:00:00.000Z", now)).toBe("1 day ago");
  expect(relativeTimeLabel("2026-12-12T12:00:00.000Z", now)).toBe("2 days ago");
  expect(relativeTimeLabel("2026-10-14T12:00:00.000Z", now)).toBe("2 months ago");
  expect(relativeTimeLabel("2025-12-14T12:00:00.000Z", now)).toBe("1 year ago");
});

test("labels a duration in the largest whole unit", () => {
  expect(durationLabel(0)).toBe("1 second");
  expect(durationLabel(1)).toBe("1 second");
  expect(durationLabel(45)).toBe("45 seconds");
  expect(durationLabel(59.4)).toBe("59 seconds");
  expect(durationLabel(60)).toBe("1 minute");
  expect(durationLabel(150)).toBe("3 minutes");
  expect(durationLabel(3600)).toBe("1 hour");
  expect(durationLabel(7200)).toBe("2 hours");
});

test("returns null for missing timestamps and treats a future value as now", () => {
  expect(relativeTimeLabel(null, now)).toBeNull();
  expect(relativeTimeLabel(undefined, now)).toBeNull();
  expect(relativeTimeLabel("", now)).toBeNull();
  expect(relativeTimeLabel("not a date", now)).toBeNull();
  expect(relativeTimeLabel("2026-12-14T12:05:00.000Z", now)).toBe("Just now");
});
