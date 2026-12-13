import { expect, test } from "vitest";
import { draftBaseline, draftChanged } from "../src/app/draft-state";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

test("every field counts as a change, including fields the baseline does not know", () => {
  const baseline = { title: "Draft" };
  expect(draftChanged(baseline, form({ title: "Draft" }))).toBe(false);
  expect(draftChanged(baseline, form({ title: "Draft", body: "" }))).toBe(false);
  expect(draftChanged(baseline, form({ title: "Draft", body: "Added later" }))).toBe(true);
  expect(draftChanged(baseline, form({ title: "Changed" }))).toBe(true);
  expect(draftChanged({ title: "", group: "on" }, form({ title: "" }))).toBe(true);
  expect(draftBaseline(form({ title: "Saved", body: "Text" }))).toEqual({ title: "Saved", body: "Text" });
});
